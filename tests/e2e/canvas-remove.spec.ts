import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Canvas removal: the AppBar canvas picker shows a ✕ on each canvas chip (when >1
 * canvas exists). Clicking it dispatches `removeCanvas`, which reassigns that
 * canvas's monitors to a fallback, drops its camera, and removes its nodes (main
 * tears down their PTYs/views). The AppBar lives in a fixed, un-scaled header, so
 * the ✕ is reliably clickable (unlike a node's ✕ inside the transformed canvas).
 */
type CanvasWindow = Window & { mosaic: MosaicApi; __canvasState?: () => CanvasState };

let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-cvrm-e2e-'));
  app = await _electron.launch({ args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`] });
  page = await app.firstWindow();
  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  await page.waitForFunction(() => typeof (window as unknown as CanvasWindow).__canvasState === 'function');
});

test.afterAll(async () => {
  await app?.close();
});

test('removing a canvas drops its camera + nodes and the chip disappears', async () => {
  // Create a 2nd canvas ('cv2') with a node on it — no monitor is moved to it, so the
  // seeded monitor stays on its own canvas. canvasIds counts a canvas with a camera.
  await page.evaluate(() => {
    const d = (window as unknown as CanvasWindow).mosaic.canvas.dispatch;
    d({ type: 'setCamera', canvasId: 'cv2', camera: { panX: 0, panY: 0, zoom: 1 } });
    d({ type: 'addNode', node: { kind: 'editor', id: 'cv2-e', canvasId: 'cv2', x: 0, y: 0, width: 600, height: 400 } });
  });

  // The AppBar now offers a remove ✕ for cv2 (because >1 canvas exists).
  const removeX = page.locator('button[aria-label="Remove canvas cv2"]');
  await expect.poll(() => removeX.count()).toBe(1);

  await removeX.click();

  // cv2 is gone: its camera dropped, its node removed, its chip/✕ no longer rendered.
  await expect
    .poll(() => page.evaluate(() => 'cv2' in (window as unknown as CanvasWindow).__canvasState!().cameras))
    .toBe(false);
  await expect
    .poll(() => page.evaluate(() => 'cv2-e' in (window as unknown as CanvasWindow).__canvasState!().nodes))
    .toBe(false);
  await expect.poll(() => removeX.count()).toBe(0); // back to one canvas ⇒ no remove affordance
  // The canvas is still alive.
  expect(await page.evaluate(() => typeof (window as unknown as CanvasWindow).__canvasState === 'function')).toBe(true);
});
