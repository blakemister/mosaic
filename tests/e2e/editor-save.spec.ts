import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Editor save-to-disk (Ctrl+S → the confined files.write IPC). The files root is
 * pointed at a throwaway temp dir via MOSAIC_FILES_ROOT (never the real home), an
 * editor node opens a file in it, the in-app `__editors` seam edits the buffer and
 * fires the `mosaic.save` action, and the test asserts the bytes landed on disk —
 * plus the dirty dot appears on an edit and clears on save.
 */
type EditorWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __editors?: Record<string, { getModel: () => { getValue: () => string; setValue: (v: string) => void } | null; trigger: (source: string, id: string, payload: unknown) => void }>;
};

let app: ElectronApplication;
let page: Page;
let canvasId: string;
let filesRoot: string;
let filePath: string;

const INITIAL = 'initial contents\n';
const EDITED = 'SAVED BY THE E2E\nsecond line\n';

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-edsave-user-'));
  filesRoot = mkdtempSync(join(tmpdir(), 'mosaic-edsave-root-'));
  filePath = join(filesRoot, 'note.txt');
  writeFileSync(filePath, INITIAL, 'utf8');

  app = await _electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
    env: { ...process.env, MOSAIC_FILES_ROOT: filesRoot },
  });
  page = await app.firstWindow();
  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  await page.waitForFunction(() => typeof (window as unknown as EditorWindow).__canvasState === 'function');
  canvasId = (await page.evaluate(
    () => Object.values((window as unknown as EditorWindow).__canvasState!().assignments)[0],
  )) as string;
});

test.afterAll(async () => {
  await app?.close();
  rmSync(filesRoot, { recursive: true, force: true });
});

test('Ctrl+S writes the editor buffer to disk; the dirty dot tracks unsaved state', async () => {
  // Open an editor node on the seeded file. It loads INITIAL through files.readFile.
  await page.evaluate(
    ({ c, p }) =>
      (window as unknown as EditorWindow).mosaic.canvas.dispatch({
        type: 'addNode',
        node: { kind: 'editor', id: 'ed-save', canvasId: c, x: 60, y: 60, width: 700, height: 460, path: p },
      }),
    { c: canvasId, p: filePath },
  );

  // Wait for the async load to fill the model with the file's content (so editing
  // now won't be clobbered by the load, and the save baseline is established).
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as EditorWindow).__editors?.['ed-save']?.getModel()?.getValue()),
    )
    .toBe(INITIAL);

  // Clean to start: no dirty dot.
  await expect(page.locator('[data-editor-dirty]')).toHaveCount(0);

  // Edit the buffer through the seam → the model diverges from the saved baseline.
  await page.evaluate((v) => {
    (window as unknown as EditorWindow).__editors!['ed-save'].getModel()!.setValue(v);
  }, EDITED);

  // The dirty dot appears, and the file on disk is still the original (unsaved).
  await expect(page.locator('[data-editor-dirty]')).toHaveCount(1);
  expect(readFileSync(filePath, 'utf8')).toBe(INITIAL);

  // Fire the save action (what Ctrl+S triggers).
  await page.evaluate(() => {
    (window as unknown as EditorWindow).__editors!['ed-save'].trigger('e2e', 'mosaic.save', null);
  });

  // The bytes land on disk…
  await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(EDITED);
  // …and the dirty dot clears (the buffer now matches the saved baseline).
  await expect(page.locator('[data-editor-dirty]')).toHaveCount(0);
});

test('a path-less scratch buffer never writes (no save target) and never crashes on save', async () => {
  await page.evaluate(
    (c) =>
      (window as unknown as EditorWindow).mosaic.canvas.dispatch({
        type: 'addNode',
        node: { kind: 'editor', id: 'ed-scratch', canvasId: c, x: 60, y: 560, width: 700, height: 460 },
      }),
    canvasId,
  );
  // The scratch editor mounts.
  await expect
    .poll(() => page.evaluate(() => Boolean((window as unknown as EditorWindow).__editors?.['ed-scratch'])))
    .toBe(true);

  // Type into it, then fire save — there is no path, so it is a no-op (no throw,
  // no dirty dot, and nothing written anywhere).
  await page.evaluate(() => {
    const ed = (window as unknown as EditorWindow).__editors!['ed-scratch'];
    ed.getModel()!.setValue('scratch text that has nowhere to save');
    ed.trigger('e2e', 'mosaic.save', null);
  });
  await expect(page.locator('[data-node-id="ed-scratch"] [data-editor-dirty]')).toHaveCount(0);
  // The canvas is still alive (save on a scratch buffer didn't crash the renderer).
  expect(await page.evaluate(() => typeof (window as unknown as EditorWindow).__canvasState === 'function')).toBe(true);
});
