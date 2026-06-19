import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

type CanvasWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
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
