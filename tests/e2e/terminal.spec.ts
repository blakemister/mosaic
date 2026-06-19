import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';

type TerminalWindow = Window & {
  __terminals?: Record<string, () => string>;
  __canvasState?: () => { nodes: Record<string, { x: number }> };
};

let app: ElectronApplication;
let page: Page;
let nodeId: string;

const readOwn = (): Promise<string> =>
  page.evaluate((id) => (window as unknown as TerminalWindow).__terminals?.[id]?.() ?? '', nodeId);

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-e2e-'));
  app = await _electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
  });
  page = await app.firstWindow();
  const displayId = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
  nodeId = `term-${displayId}`;
  // First run opens on the launch screen — enter the workspace.
  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  // Wait for this window's OWN (owner) terminal to mount and register its reader.
  await page.waitForFunction(
    (id) => typeof (window as unknown as TerminalWindow).__terminals?.[id] === 'function',
    nodeId,
  );
});

test.afterAll(async () => {
  await app?.close();
});

test('spawns a pane, routes keystrokes to the PTY, and renders shell output', async () => {
  await expect.poll(async () => (await readOwn()).length, { timeout: 25_000 }).toBeGreaterThan(0);

  await page.locator(`[data-node-id="${nodeId}"] .xterm`).click();
  await page.keyboard.type('echo MOSAIC_E2E""_OK');
  await page.keyboard.press('Enter');

  await expect.poll(readOwn, { timeout: 25_000 }).toContain('MOSAIC_E2E_OK');
});

test('dragging a node header moves it across world space', async () => {
  const xOf = (): Promise<number> =>
    page.evaluate((id) => (window as unknown as TerminalWindow).__canvasState!().nodes[id]?.x ?? 0, nodeId);
  const before = await xOf();

  const header = page.locator(`[data-node-id="${nodeId}"] > div`).first();
  const box = await header.boundingBox();
  if (!box) throw new Error('node header has no bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 140, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();

  await expect.poll(xOf).toBeGreaterThan(before);
});
