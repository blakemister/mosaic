import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { FilesReadDirResult, MosaicApi } from '../../src/shared/types';

/**
 * In-app proof that the file-browser node's IPC + path confinement work end-to-end
 * in the real main process: a files node lists the home ROOT, and a read OUTSIDE
 * the root is rejected by the main-side guard (not the renderer affordance).
 */
type FilesWindow = Window & { mosaic: MosaicApi; __canvasState?: () => CanvasState };

let app: ElectronApplication;
let page: Page;
let canvasId: string;

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-files-e2e-'));
  app = await _electron.launch({ args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`] });
  page = await app.firstWindow();
  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  await page.waitForFunction(() => typeof (window as unknown as FilesWindow).__canvasState === 'function');
  canvasId = (await page.evaluate(
    () => Object.values((window as unknown as FilesWindow).__canvasState!().assignments)[0],
  )) as string;
  // Spawn a files node (cwd:'' ⇒ the main-side root = the user's home dir).
  await page.evaluate(
    (c) =>
      (window as unknown as FilesWindow).mosaic.canvas.dispatch({
        type: 'addNode',
        node: { kind: 'files', id: 'files-1', canvasId: c, x: 60, y: 60, width: 800, height: 480, cwd: '' },
      }),
    canvasId,
  );
});

test.afterAll(async () => {
  await app?.close();
});

test('the files node renders and lists the home root via the real IPC', async () => {
  await expect.poll(() => page.locator('[data-node-id="files-1"]').count()).toBe(1);
  const result = (await page.evaluate(
    (id) => (window as unknown as FilesWindow).mosaic.files.readDir({ id, path: '' }),
    'files-1',
  )) as FilesReadDirResult;
  expect(result.path.length).toBeGreaterThan(0); // an absolute home path
  expect(result.entries.length).toBeGreaterThan(0); // a home dir always has entries
});

test('a read OUTSIDE the root is rejected by the main-side confinement guard', async () => {
  // C:\Windows\System32 is never inside the user's home — the guard must reject it,
  // and the rejection must come from MAIN (the renderer can request any path).
  await expect(
    page.evaluate(
      (id) => (window as unknown as FilesWindow).mosaic.files.readDir({ id, path: 'C:\\Windows\\System32' }),
      'files-1',
    ),
  ).rejects.toThrow(/escapes the allowed root/);
});
