import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasNode, CanvasState } from '../../src/shared/canvas';
import { fitNodeCamera, type Camera, type Point } from '../../src/shared/geometry';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Feature 2 — Ctrl+click a terminal animates the camera to fit/center it, then
 * commits ONE final setCamera that snaps every window of the canvas to that frame
 * (F2-A3, A4, A9, A10). The fit math is asserted ABSOLUTELY: the committed camera
 * must equal `fitNodeCamera(...)` computed from the node + the window's reported
 * scaleFactor / physicalOffset / inner size.
 */

const BAR_H = 36; // theme.ts AppBar overlay
const FIT_MARGIN = 0.08; // CanvasView FIT_MARGIN
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

type Diag = { scaleFactor: number; physicalOffset: Point; camera: Camera; innerWidth: number; innerHeight: number };
type CtrlZoomWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __diag?: () => Diag;
  __terminals?: Record<string, () => string>;
};

/** Wait until the node's xterm body has mounted, so its `.xterm` rect is hittable. */
const waitForTerminal = (page: Page, nodeId: string): Promise<unknown> =>
  page.waitForFunction(
    (id) => typeof (window as unknown as CtrlZoomWindow).__terminals?.[id] === 'function',
    nodeId,
  );

/**
 * Ctrl+click a node sub-element (body `.xterm` or header). Uses the LOCATOR click
 * with the Control modifier so Playwright auto-waits for actionability and
 * re-resolves the element's on-screen position at click time — no stale
 * boundingBox race when the camera was just changed (which re-scales the node).
 */
const ctrlClick = (page: Page, locator: ReturnType<Page['locator']>): Promise<void> =>
  locator.click({ modifiers: ['Control'] });

const readCanvas = (page: Page): Promise<CanvasState> =>
  page.evaluate(() => (window as unknown as CtrlZoomWindow).__canvasState!());
const diagOf = (page: Page): Promise<Diag> => page.evaluate(() => (window as unknown as CtrlZoomWindow).__diag!());
const cameraOf = (page: Page, id: string): Promise<Camera> =>
  page.evaluate((c) => (window as unknown as CtrlZoomWindow).__canvasState!().cameras[c]!, id);
const nodeOf = (page: Page, id: string): Promise<CanvasNode> =>
  page.evaluate((nid) => (window as unknown as CtrlZoomWindow).__canvasState!().nodes[nid]!, id);

/** The expected fit camera for `node` given a window's reported view. */
const expectedFit = (node: CanvasNode, d: Diag): Camera =>
  fitNodeCamera(
    { x: node.x, y: node.y, width: node.width, height: node.height },
    { width: d.innerWidth, height: d.innerHeight },
    { topInset: BAR_H, margin: FIT_MARGIN, minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM, physicalOffset: d.physicalOffset, scaleFactor: d.scaleFactor },
  );

const expectCameraClose = (got: Camera, want: Camera): void => {
  expect(got.zoom).toBeCloseTo(want.zoom, 3);
  expect(got.panX).toBeCloseTo(want.panX, 1);
  expect(got.panY).toBeCloseTo(want.panY, 1);
};

const resetCamera = async (page: Page, canvasId: string, camera: Camera): Promise<void> => {
  await page.evaluate(
    ({ id, c }) => (window as unknown as CtrlZoomWindow).mosaic.canvas.dispatch({ type: 'setCamera', canvasId: id, camera: c }),
    { id: canvasId, c: camera },
  );
  await expect.poll(async () => (await cameraOf(page, canvasId)).zoom).toBeCloseTo(camera.zoom, 5);
};

// ── single-window: fit math, no side effects, header == body ────────────────

test.describe('ctrl-zoom (single window)', () => {
  let app: ElectronApplication;
  let page: Page;

  test.beforeAll(async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-ctrlzoom-'));
    app = await _electron.launch({
      args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
    });
    page = await app.firstWindow();
    await page.getByRole('button', { name: /Enter the workspace/ }).click();
    await page.waitForFunction(() => typeof (window as unknown as CtrlZoomWindow).__diag === 'function');
  });

  test.afterAll(async () => {
    await app?.close();
  });

  const canvasIdOf = async (): Promise<string> => {
    const id = Object.values((await readCanvas(page)).assignments)[0];
    if (!id) throw new Error('no canvas assigned');
    return id;
  };
  const ownNodeId = async (): Promise<string> => {
    const displayId = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
    return `term-${displayId}`;
  };

  test('Ctrl+click a terminal body commits the fit camera (F2-A3)', async () => {
    const canvasId = await canvasIdOf();
    const nodeId = await ownNodeId();
    await waitForTerminal(page, nodeId); // body must be mounted to be hittable
    // Zoom out + offset so the fit is a real change, and the node is hittable.
    await resetCamera(page, canvasId, { panX: 0, panY: 0, zoom: 0.5 });
    const node = await nodeOf(page, nodeId);
    const d = await diagOf(page);
    const want = expectedFit(node, d);

    await ctrlClick(page, page.locator(`[data-node-id="${nodeId}"] .xterm`));

    await expect.poll(async () => (await cameraOf(page, canvasId)).zoom).toBeCloseTo(want.zoom, 3);
    expectCameraClose(await cameraOf(page, canvasId), want);
  });

  test('Ctrl+click does not spawn, move the node, or leak a pan (F2-A4)', async () => {
    const canvasId = await canvasIdOf();
    const nodeId = await ownNodeId();
    await resetCamera(page, canvasId, { panX: 0, panY: 0, zoom: 0.5 });
    const before = await readCanvas(page);
    const nodeCountBefore = Object.keys(before.nodes).length;
    const node = before.nodes[nodeId]!;

    await ctrlClick(page, page.locator(`[data-node-id="${nodeId}"] .xterm`));

    // Let the ~240ms animation settle, then assert no side effects.
    const d = await diagOf(page);
    const want = expectedFit(node, d);
    await expect.poll(async () => (await cameraOf(page, canvasId)).zoom).toBeCloseTo(want.zoom, 3);

    const after = await readCanvas(page);
    expect(Object.keys(after.nodes).length).toBe(nodeCountBefore); // no spawn
    expect(after.nodes[nodeId]!.x).toBe(node.x); // no header drag
    expect(after.nodes[nodeId]!.y).toBe(node.y);

    // A plain hover afterward must NOT move the camera (no leaked pan listener).
    // Re-resolve the body rect at the settled (now zoomed-in) camera.
    const box = await page.locator(`[data-node-id="${nodeId}"] .xterm`).boundingBox();
    if (!box) throw new Error('terminal body has no bounding box');
    const settled = await cameraOf(page, canvasId);
    await page.mouse.move(box.x + 30, box.y + 30, { steps: 4 });
    await page.waitForTimeout(80);
    expectCameraClose(await cameraOf(page, canvasId), settled);
  });

  test('Ctrl+click on the header lands the SAME fit camera as the body (F2-A9)', async () => {
    const canvasId = await canvasIdOf();
    const nodeId = await ownNodeId();

    // Body fit.
    await resetCamera(page, canvasId, { panX: 0, panY: 0, zoom: 0.5 });
    const node = await nodeOf(page, nodeId);
    const d = await diagOf(page);
    const want = expectedFit(node, d);
    await ctrlClick(page, page.locator(`[data-node-id="${nodeId}"] .xterm`));
    await expect.poll(async () => (await cameraOf(page, canvasId)).zoom).toBeCloseTo(want.zoom, 3);
    const afterBody = await cameraOf(page, canvasId);
    expectCameraClose(afterBody, want);

    // Reset, then header fit — must match the body fit (same node, same target).
    await resetCamera(page, canvasId, { panX: 0, panY: 0, zoom: 0.5 });
    await ctrlClick(page, page.locator(`[data-node-id="${nodeId}"] > div`).first());
    await expect.poll(async () => (await cameraOf(page, canvasId)).zoom).toBeCloseTo(want.zoom, 3);
    const afterHeader = await cameraOf(page, canvasId);
    expectCameraClose(afterHeader, afterBody); // header == body
  });
});

// ── multi-window: the single final setCamera snaps the other window (F2-A10) ──

const DISPLAYS = [
  { id: 'L', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
  { id: 'R', bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
];

test.describe('ctrl-zoom (cross-window snap)', () => {
  let app: ElectronApplication;
  const pages = new Map<string, Page>();

  test.beforeAll(async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-ctrlzoom-multi-'));
    app = await _electron.launch({
      args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
      env: { ...process.env, MOSAIC_FAKE_DISPLAYS: JSON.stringify(DISPLAYS) },
    });
    await expect.poll(() => app.windows().length).toBe(2);
    for (const p of app.windows()) {
      const id = await p.evaluate(() => new URLSearchParams(location.search).get('displayId'));
      if (id) pages.set(id, p);
    }
    expect([...pages.keys()].sort()).toEqual(['L', 'R']);
    const first = pages.get('L')!;
    await first.getByRole('button', { name: /Enter the workspace/ }).click();
    for (const p of pages.values()) {
      await p.waitForFunction(() => typeof (window as unknown as CtrlZoomWindow).__diag === 'function');
    }
  });

  test.afterAll(async () => {
    await app?.close();
  });

  test('Ctrl+click in one window snaps the OTHER window to the same fit camera (F2-A10)', async () => {
    const initiator = pages.get('L')!;
    const other = pages.get('R')!;
    // L and R share one canvas (both assigned by first-run default to the same id).
    const state = await readCanvas(initiator);
    const canvasId = state.assignments.L;
    expect(canvasId).toBeTruthy();
    expect(state.assignments.R).toBe(canvasId);

    await waitForTerminal(initiator, 'term-L'); // body must be mounted to be hittable
    await resetCamera(initiator, canvasId!, { panX: 0, panY: 0, zoom: 0.5 });
    const node = await nodeOf(initiator, 'term-L');
    const d = await diagOf(initiator);
    const want = expectedFit(node, d);

    const body = initiator.locator('[data-node-id="term-L"] .xterm');
    const box = await body.boundingBox();
    if (!box) throw new Error('term-L body has no bounding box');
    await initiator.keyboard.down('Control');
    await initiator.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await initiator.keyboard.up('Control');

    // The initiator commits the fit; the broadcast snaps the OTHER window to the
    // identical camera (the shared camera is per-canvas, mirrored in every window).
    await expect.poll(async () => (await cameraOf(other, canvasId!)).zoom).toBeCloseTo(want.zoom, 3);
    expectCameraClose(await cameraOf(other, canvasId!), want);
    expectCameraClose(await cameraOf(initiator, canvasId!), want);
  });
});
