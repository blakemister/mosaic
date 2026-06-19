import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

type CanvasWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
};

const MAIN = resolve(__dirname, '../../out/main/index.js');
const NEW_CANVAS = 'persist-canvas';

test('monitor→canvas assignment survives a restart (persistence)', async () => {
  // A fresh, isolated userData so this run starts from defaults.
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-persist-e2e-'));

  // First launch: reassign this monitor to a fresh canvas, wait for the debounced
  // save, then quit.
  const app1 = await _electron.launch({ args: [MAIN, `--user-data-dir=${userDataDir}`] });
  const page1 = await app1.firstWindow();
  await page1.waitForFunction(() => typeof (window as unknown as CanvasWindow).__canvasState === 'function');
  const displayId = await page1.evaluate(() => new URLSearchParams(location.search).get('displayId'));

  await page1.evaluate(
    ([d, c]) => (window as unknown as CanvasWindow).mosaic.canvas.dispatch({ type: 'assignMonitor', displayId: d!, canvasId: c! }),
    [displayId, NEW_CANVAS] as const,
  );
  await expect
    .poll(() => page1.evaluate((d) => (window as unknown as CanvasWindow).__canvasState!().assignments[d], displayId!))
    .toBe(NEW_CANVAS);
  await page1.waitForTimeout(800); // let the debounced layout save flush to disk
  await app1.close();

  // Second launch with the SAME userData: the assignment must be restored.
  const app2 = await _electron.launch({ args: [MAIN, `--user-data-dir=${userDataDir}`] });
  const page2 = await app2.firstWindow();
  await page2.waitForFunction(() => typeof (window as unknown as CanvasWindow).__canvasState === 'function');
  const restored = await page2.evaluate((d) => (window as unknown as CanvasWindow).__canvasState!().assignments[d], displayId!);
  await app2.close();

  expect(restored).toBe(NEW_CANVAS);
});
