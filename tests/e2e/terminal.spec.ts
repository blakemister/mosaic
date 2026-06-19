import { resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';

type TerminalWindow = Window & { __readTerminal?: () => string };

let app: ElectronApplication;
let page: Page;

const readTerminal = (): Promise<string> =>
  page.evaluate(() => (window as TerminalWindow).__readTerminal?.() ?? '');

test.beforeAll(async () => {
  app = await _electron.launch({ args: [resolve(__dirname, '../../out/main/index.js')] });
  page = await app.firstWindow();
  await page.waitForSelector('.xterm', { timeout: 30_000 });
});

test.afterAll(async () => {
  await app?.close();
});

test('spawns a pane, routes keystrokes to the PTY, and renders shell output', async () => {
  // The read seam is installed once the pane has mounted its terminal.
  await page.waitForFunction(() => typeof (window as TerminalWindow).__readTerminal === 'function');

  // The shell came up and produced a prompt (some output).
  await expect.poll(async () => (await readTerminal()).length, { timeout: 25_000 }).toBeGreaterThan(0);

  await page.locator('.xterm').click();
  // The `""` makes the echoed INPUT line differ from the command OUTPUT, so a
  // clean marker match proves the shell actually executed the typed line —
  // i.e. keystroke → PTY → shell → output → render all worked.
  await page.keyboard.type('echo MOSAIC_E2E""_OK');
  await page.keyboard.press('Enter');

  await expect.poll(readTerminal, { timeout: 25_000 }).toContain('MOSAIC_E2E_OK');
});
