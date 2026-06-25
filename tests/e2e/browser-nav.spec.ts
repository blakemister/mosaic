import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

/**
 * The browser node's nav chrome (F: browser nav row). A DOM row above the native
 * overlay holds back/forward/reload + an address bar + a loading spinner. This
 * proves the row renders, reflects the broadcast nav state (back/forward disabled
 * with no history; spinner hidden when idle), and that interacting with it never
 * crashes the canvas. The IPC verbs themselves (goBack/navigate/loading) are
 * covered by web-contents-view-manager.test.ts; the overlay inset that leaves room
 * for the row is asserted in browser-node.spec.ts.
 */
type NavWindow = Window & { mosaic: MosaicApi; __canvasState?: () => CanvasState };

let app: ElectronApplication;
let page: Page;
let canvasId: string;

const node = (id: string) => `[data-node-id="${id}"]`;

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-bnav-e2e-'));
  app = await _electron.launch({ args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`] });
  page = await app.firstWindow();
  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  await page.waitForFunction(() => typeof (window as unknown as NavWindow).__canvasState === 'function');
  canvasId = (await page.evaluate(
    () => Object.values((window as unknown as NavWindow).__canvasState!().assignments)[0],
  )) as string;

  await page.evaluate(
    (c) =>
      (window as unknown as NavWindow).mosaic.canvas.dispatch({
        type: 'addNode',
        node: { kind: 'browser', id: 'bn-1', canvasId: c, x: 60, y: 60, width: 760, height: 480, url: 'https://example.com' },
      }),
    canvasId,
  );
  await expect(page.locator(node('bn-1'))).toHaveCount(1);
});

test.afterAll(async () => {
  await app?.close();
});

test('the nav row renders back/forward/reload + an address bar + a hidden idle spinner', async () => {
  const root = page.locator(node('bn-1'));
  await expect(root.locator('button[aria-label="Back"]')).toHaveCount(1);
  await expect(root.locator('button[aria-label="Forward"]')).toHaveCount(1);
  await expect(root.locator('button[aria-label="Reload"]')).toHaveCount(1);
  await expect(root.locator('input[aria-label="Address"]')).toHaveCount(1);

  // Fresh view, no history → back/forward disabled (driven by the initial broadcast).
  await expect.poll(() => root.locator('button[aria-label="Back"]').isDisabled()).toBe(true);
  await expect.poll(() => root.locator('button[aria-label="Forward"]').isDisabled()).toBe(true);
  await expect(root.locator('button[aria-label="Reload"]')).toBeEnabled();

  // Idle: the spinner is present but hidden (loading=false in the initial state).
  await expect(root.locator('[data-browser-loading]')).toHaveAttribute('data-browser-loading', '0');
});

test('typing a URL + Enter and clicking reload/back never crashes the canvas', async () => {
  const root = page.locator(node('bn-1'));
  const address = root.locator('input[aria-label="Address"]');

  // The address bar accepts input and submits on Enter (the navigate path).
  await address.fill('anthropic.com');
  await address.press('Enter');

  // The nav buttons fire their verbs. dispatchEvent is the documented escape hatch
  // for a control inside the CSS-scale()d canvas (see node-close.spec).
  await root.locator('button[aria-label="Reload"]').dispatchEvent('click');
  await root.locator('button[aria-label="Back"]').dispatchEvent('click'); // disabled → no-op, must not throw

  // The node still exists and the renderer is alive — none of the above crashed it.
  expect(await page.evaluate(() => 'bn-1' in (window as unknown as NavWindow).__canvasState!().nodes)).toBe(true);
  expect(await page.evaluate(() => typeof (window as unknown as NavWindow).__canvasState === 'function')).toBe(true);
});
