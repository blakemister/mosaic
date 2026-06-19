import { resolve } from 'node:path';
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
  app = await _electron.launch({ args: [resolve(__dirname, '../../out/main/index.js')] });
  page = await app.firstWindow();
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
