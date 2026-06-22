import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

type CanvasWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __terminals?: Record<string, () => string>;
};

let app: ElectronApplication;
let page: Page;

const readCanvas = (): Promise<CanvasState> =>
  page.evaluate(() => (window as unknown as CanvasWindow).__canvasState!());

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-e2e-'));
  app = await _electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
  });
  page = await app.firstWindow();
  // First run opens on the launch screen — enter the workspace.
  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  await page.waitForFunction(() => typeof (window as unknown as CanvasWindow).__canvasState === 'function');
});

test.afterAll(async () => {
  await app?.close();
});

test('canvas state mirrors main, and a dispatched action round-trips back', async () => {
  // First-run default assigns this window's monitor to the shared canvas, so the
  // mirror already carries an assignment and a camera for it.
  const initial = await readCanvas();
  const canvasId = Object.values(initial.assignments)[0];
  expect(canvasId).toBeTruthy();
  expect(initial.cameras[canvasId!]).toBeTruthy();

  // Dispatch a camera change from the renderer; it must flow renderer → main
  // reducer → broadcast → mirror.
  await page.evaluate((id) => {
    (window as unknown as CanvasWindow).mosaic.canvas.dispatch({
      type: 'setCamera',
      canvasId: id,
      camera: { panX: 123, panY: 45, zoom: 2 },
    });
  }, canvasId!);

  await expect
    .poll(() => page.evaluate((id) => (window as unknown as CanvasWindow).__canvasState!().cameras[id]?.zoom, canvasId!))
    .toBe(2);

  const after = await page.evaluate((id) => (window as unknown as CanvasWindow).__canvasState!().cameras[id], canvasId!);
  expect(after).toEqual({ panX: 123, panY: 45, zoom: 2 });
});

test('wheel zooms and a middle-button drag pans the shared camera', async () => {
  const before = await readCanvas();
  const canvasId = Object.values(before.assignments)[0]!;
  const startZoom = before.cameras[canvasId]!.zoom;
  const startPan = before.cameras[canvasId]!.panX;
  const zoomOf = (id: string) =>
    page.evaluate((c) => (window as unknown as CanvasWindow).__canvasState!().cameras[c]?.zoom, id);
  const panOf = (id: string) =>
    page.evaluate((c) => (window as unknown as CanvasWindow).__canvasState!().cameras[c]?.panX, id);

  // Wheel up → zoom in (the viewport listener catches the wheel wherever it is).
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, -240);
  await expect.poll(() => zoomOf(canvasId)).toBeGreaterThan(startZoom);

  // Middle-button drag pans anywhere (not just empty background).
  await page.mouse.move(300, 300);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(180, 300, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(() => panOf(canvasId)).not.toBe(startPan);
});

// ── Feature 3: Shift+drag pans the canvas even over a terminal/object ─────────
// These assert the shift-pan tier of the shared precedence gate: pan from
// anywhere with Shift held, over a node header or a terminal body, without moving
// or selecting the node — and prove the no-modifier behavior is unchanged. They
// run BEFORE the canvas-reassign test below, which moves this window off the
// seeded `term-<displayId>` node these tests target.

const canvasIdOf = async (): Promise<string> => {
  const state = await readCanvas();
  const id = Object.values(state.assignments)[0];
  if (!id) throw new Error('no canvas assigned to this window');
  return id;
};

const panOf = (id: string): Promise<number> =>
  page.evaluate((c) => (window as unknown as CanvasWindow).__canvasState!().cameras[c]?.panX ?? 0, id);

/** This window's own (owner) terminal node id; spawned on enter as `term-<displayId>`. */
const ownNodeId = async (): Promise<string> => {
  const displayId = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
  return `term-${displayId}`;
};

/**
 * Reset the camera to the origin so the seeded node (world ~40,40) sits visibly
 * in the top-left of the viewport regardless of camera drift from earlier tests,
 * making its header / `.xterm` body reliably hittable for the Shift-pan gestures.
 */
const resetCameraToOrigin = async (canvasId: string): Promise<void> => {
  await page.evaluate(
    (id) =>
      (window as unknown as CanvasWindow).mosaic.canvas.dispatch({
        type: 'setCamera',
        canvasId: id,
        camera: { panX: 0, panY: 0, zoom: 1 },
      }),
    canvasId,
  );
  await expect.poll(() => panOf(canvasId)).toBe(0);
};

test('Shift+drag over a terminal body pans the shared camera (criterion 5)', async () => {
  const canvasId = await canvasIdOf();
  const nodeId = await ownNodeId();
  // Wait for the terminal to mount so its .xterm body is hittable.
  await page.waitForFunction(
    (id) => typeof (window as unknown as CanvasWindow).__terminals?.[id] === 'function',
    nodeId,
  );
  await resetCameraToOrigin(canvasId);
  const term = page.locator(`[data-node-id="${nodeId}"] .xterm`);
  const box = await term.boundingBox();
  if (!box) throw new Error('terminal body has no bounding box');
  const before = await panOf(canvasId);

  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 160, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');

  await expect.poll(() => panOf(canvasId)).not.toBe(before);
});

test('Shift+drag on a node header pans but does NOT move the node (criterion 4)', async () => {
  const canvasId = await canvasIdOf();
  const nodeId = await ownNodeId();
  const xOf = (): Promise<number> =>
    page.evaluate((id) => (window as unknown as CanvasWindow).__canvasState!().nodes[id]?.x ?? 0, nodeId);

  await resetCameraToOrigin(canvasId);
  const header = page.locator(`[data-node-id="${nodeId}"] > div`).first();
  const box = await header.boundingBox();
  if (!box) throw new Error('node header has no bounding box');
  const nodeXBefore = await xOf();
  const panBefore = await panOf(canvasId);

  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 150, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');

  await expect.poll(() => panOf(canvasId)).not.toBe(panBefore); // camera panned
  expect(await xOf()).toBe(nodeXBefore); // node did NOT move
});

test('Shift+drag over a terminal does not select text in xterm (criterion 6)', async () => {
  const canvasId = await canvasIdOf();
  const nodeId = await ownNodeId();
  await resetCameraToOrigin(canvasId);
  const term = page.locator(`[data-node-id="${nodeId}"] .xterm`);
  const box = await term.boundingBox();
  if (!box) throw new Error('terminal body has no bounding box');

  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + 40, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 40, box.y + 20, { steps: 8 }); // a wide horizontal sweep
  await page.mouse.up();
  await page.keyboard.up('Shift');

  // The capture-phase interceptor stopPropagation'd the press before xterm saw
  // it, so no selection ever started: the document carries no selected text.
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
  expect(selected).toBe('');
});

test('release-Shift mid-drag keeps panning, and the listener cleans up (criterion 9)', async () => {
  const canvasId = await canvasIdOf();
  const nodeId = await ownNodeId();
  await resetCameraToOrigin(canvasId);
  const term = page.locator(`[data-node-id="${nodeId}"] .xterm`);
  const box = await term.boundingBox();
  if (!box) throw new Error('terminal body has no bounding box');
  const before = await panOf(canvasId);

  // Latch the pan at pointerdown, release Shift mid-gesture, keep dragging.
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2, { steps: 4 });
  await page.keyboard.up('Shift'); // release Shift MID-drag
  await page.mouse.move(box.x + box.width / 2 - 200, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => panOf(canvasId)).not.toBe(before);

  // The gesture ended cleanly: a subsequent plain hover (no buttons) must NOT
  // keep panning (no wedged/leaked pan listener).
  const settled = await panOf(canvasId);
  await page.mouse.move(box.x + 60, box.y + 60, { steps: 4 });
  await page.waitForTimeout(80);
  expect(await panOf(canvasId)).toBe(settled);
});

test('no-Shift drag on a terminal body still types/selects — PTY routing intact (criterion 2)', async () => {
  const canvasId = await canvasIdOf();
  const nodeId = await ownNodeId();
  await resetCameraToOrigin(canvasId);
  const readOwn = (): Promise<string> =>
    page.evaluate((id) => (window as unknown as CanvasWindow).__terminals?.[id]?.() ?? '', nodeId);

  await page.locator(`[data-node-id="${nodeId}"] .xterm`).click();
  await page.keyboard.type('echo MOSAIC_F3""_OK');
  await page.keyboard.press('Enter');
  await expect.poll(readOwn, { timeout: 25_000 }).toContain('MOSAIC_F3_OK');
});

// Runs LAST: reassigning this window's monitor moves it off the seeded node, so
// keep it after the F3 tests that target that node.
test('the canvas picker reassigns this monitor to a new canvas live', async () => {
  const displayId = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
  expect(displayId).toBeTruthy();
  const before = await readCanvas();
  const beforeCanvas = before.assignments[displayId!];

  await page.getByRole('button', { name: '+ new' }).click();

  await expect
    .poll(() => page.evaluate((d) => (window as unknown as CanvasWindow).__canvasState!().assignments[d], displayId!))
    .not.toBe(beforeCanvas);
});
