import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type Page } from '@playwright/test';
import type { CanvasNode, CanvasState } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Integration: all four node kinds coexist on one canvas, and the three OWNED kinds
 * (browser/files/editor — the ones that carry restorable state) survive an app
 * restart via the VERSION 2 persistence migration. Auto-seeded terminals are NOT
 * persisted (they re-seed each launch), so this proves the typed-node persistence
 * end to end. Asserts on the store snapshot (deterministic), not on Monaco/browser
 * paint (which is timing-sensitive).
 */
type NodesWindow = Window & { mosaic: MosaicApi; __canvasState?: () => CanvasState };

const MAIN = resolve(__dirname, '../../out/main/index.js');

const nodesOf = (page: Page): Promise<Record<string, CanvasNode>> =>
  page.evaluate(() => (window as unknown as NodesWindow).__canvasState!().nodes);

test('all four kinds coexist and the owned kinds restore across a restart', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-nodes-e2e-'));

  const app1 = await _electron.launch({ args: [MAIN, `--user-data-dir=${userDataDir}`] });
  const page1 = await app1.firstWindow();
  await page1.getByRole('button', { name: /Enter the workspace/ }).click();
  await page1.waitForFunction(() => typeof (window as unknown as NodesWindow).__canvasState === 'function');
  const canvasId = (await page1.evaluate(
    () => Object.values((window as unknown as NodesWindow).__canvasState!().assignments)[0],
  )) as string;

  // Spawn one of each owned kind (the terminal is already seeded per display).
  await page1.evaluate((c) => {
    const d = (window as unknown as NodesWindow).mosaic.canvas.dispatch;
    d({ type: 'addNode', node: { kind: 'browser', id: 'b', canvasId: c, x: 100, y: 100, width: 800, height: 480, url: 'https://example.com' } });
    d({ type: 'addNode', node: { kind: 'files', id: 'f', canvasId: c, x: 200, y: 200, width: 800, height: 480, cwd: '' } });
    d({ type: 'addNode', node: { kind: 'editor', id: 'e', canvasId: c, x: 300, y: 300, width: 800, height: 480, path: undefined } });
  }, canvasId);

  // All four kinds present (≥1 seeded terminal + the three owned).
  await expect.poll(async () => {
    const kinds = new Set(Object.values(await nodesOf(page1)).map((n) => n.kind));
    return [...kinds].sort().join(',');
  }).toBe('browser,editor,files,terminal');

  await page1.waitForTimeout(800); // let the debounced layout save flush to disk
  await app1.close();

  // Relaunch the SAME userData — the three owned nodes must restore with their fields.
  const app2 = await _electron.launch({ args: [MAIN, `--user-data-dir=${userDataDir}`] });
  const page2 = await app2.firstWindow();
  await page2.waitForFunction(() => typeof (window as unknown as NodesWindow).__canvasState === 'function');
  const restored = await nodesOf(page2);
  await app2.close();

  expect(restored['b']).toMatchObject({ kind: 'browser', url: 'https://example.com' });
  expect(restored['f']).toMatchObject({ kind: 'files', cwd: '' });
  expect(restored['e']).toMatchObject({ kind: 'editor' });
});
