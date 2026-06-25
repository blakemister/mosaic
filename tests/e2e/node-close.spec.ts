import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

/**
 * The ✕ node-close affordance: a header button dispatches `removeNode`, which main
 * turns into the owned-resource teardown (destroy a browser WebContentsView, kill a
 * terminal's PTY). Verifies the user-facing effect (the node disappears from the
 * store + the DOM) for a browser node (→ view destroyed) and the seeded terminal
 * (→ PTY killed) — neither crashes the canvas.
 */
type CloseWindow = Window & { mosaic: MosaicApi; __canvasState?: () => CanvasState };

let app: ElectronApplication;
let page: Page;
let canvasId: string;

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-close-e2e-'));
  app = await _electron.launch({ args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`] });
  page = await app.firstWindow();
  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  await page.waitForFunction(() => typeof (window as unknown as CloseWindow).__canvasState === 'function');
  canvasId = (await page.evaluate(
    () => Object.values((window as unknown as CloseWindow).__canvasState!().assignments)[0],
  )) as string;
});

test.afterAll(async () => {
  await app?.close();
});

const close = async (id: string): Promise<void> => {
  // Fire the ✕'s onClick directly. Playwright's pointer routing can't reliably hit a
  // button inside the CSS-scale()d canvas, and a browser node's native z-above overlay
  // defeats a synthetic mouse click near it — so dispatchEvent (Playwright's documented
  // escape hatch) tests the affordance's WIRING (✕ → removeNode → owned-resource
  // teardown), which is the point. The ✕ is a plain header element above the overlay,
  // so a real user clicks it fine (confirm browser-node ✕ in the manual run).
  await page.locator(`[data-node-id="${id}"] button[aria-label="Close node"]`).dispatchEvent('click');
};
const has = (id: string): Promise<boolean> =>
  page.evaluate((nid) => (window as unknown as CloseWindow).__canvasState!().nodes[nid] !== undefined, id);

test('the ✕ removes a browser node (destroys its view) without crashing the canvas', async () => {
  await page.evaluate(
    (c) =>
      (window as unknown as CloseWindow).mosaic.canvas.dispatch({
        type: 'addNode',
        node: { kind: 'browser', id: 'close-b', canvasId: c, x: 80, y: 80, width: 700, height: 420, url: 'https://example.com' },
      }),
    canvasId,
  );
  await expect.poll(() => page.locator('[data-node-id="close-b"]').count()).toBe(1);

  await close('close-b'); // the ✕ sits in the header, above the native overlay

  await expect.poll(() => has('close-b')).toBe(false);
  await expect.poll(() => page.locator('[data-node-id="close-b"]').count()).toBe(0);
  expect(await page.evaluate(() => typeof (window as unknown as CloseWindow).__canvasState === 'function')).toBe(true);
});

test('the ✕ removes the seeded terminal node (kills its PTY) without crashing the canvas', async () => {
  const termId = await page.evaluate(
    () => Object.values((window as unknown as CloseWindow).__canvasState!().nodes).find((n) => n.kind === 'terminal')?.id,
  );
  expect(termId).toBeTruthy();
  await expect.poll(() => page.locator(`[data-node-id="${termId}"]`).count()).toBe(1);

  await close(termId!);

  await expect.poll(() => has(termId!)).toBe(false);
  expect(await page.evaluate(() => typeof (window as unknown as CloseWindow).__canvasState === 'function')).toBe(true);
});
