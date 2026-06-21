import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';

type CanvasWindow = Window & {
  __canvasState?: () => CanvasState;
};

let app: ElectronApplication;
let page: Page;

const nodeCount = (): Promise<number> =>
  page.evaluate(() => Object.keys((window as unknown as CanvasWindow).__canvasState!().nodes).length);

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-e2e-'));
  app = await _electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
  });
  page = await app.firstWindow();
  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  await page.waitForFunction(() => typeof (window as unknown as CanvasWindow).__canvasState === 'function');
});

test.afterAll(async () => {
  await app?.close();
});

// F1-5 + F1-3: the bar reads as glass (non-zero backdrop blur AND a sheen
// background distinct from the flat barFill) while staying click-through.
test('the AppBar bar is a click-through glass panel (F1-3 / F1-5)', async () => {
  const header = page.locator('header').first();
  const styles = await header.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      backdrop: cs.backdropFilter,
      webkitBackdrop: (cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter ?? '',
      pointerEvents: cs.pointerEvents,
      background: cs.backgroundImage, // the baked sheen is a linear-gradient
    };
  });

  // A non-empty backdrop-filter with a real blur (F1-5).
  const backdrop = styles.backdrop && styles.backdrop !== 'none' ? styles.backdrop : styles.webkitBackdrop;
  expect(backdrop).toContain('blur(');

  // A self-supplied sheen gradient, not solely the flat barFill (F1-5 / D2).
  expect(styles.background).toContain('gradient');

  // The fill stays click-through (F1-3).
  expect(styles.pointerEvents).toBe('none');
});

test('control clusters opt back into pointer events (F1-3)', async () => {
  const chipPE = await page
    .getByRole('button', { name: '+ new' })
    .evaluate((el) => getComputedStyle(el).pointerEvents);
  expect(chipPE).toBe('auto');

  const brandPE = await page
    .getByRole('button', { name: /back to monitor setup/i })
    .evaluate((el) => getComputedStyle(el).pointerEvents);
  expect(brandPE).toBe('auto');
});

// F1-3 (+ F7): double-clicking the bar's empty middle region passes through the
// pointer-transparent glass fill and reaches the canvas beneath — which now opens
// the F7 "Add to canvas" menu (the double-click no longer spawns directly, F7-D1).
// Picking the Terminal item then spawns the node on the canvas underneath the bar.
test('glass adds no blocking overlay — double-click through the bar opens the add-menu, picking spawns (F1-3 / F7)', async () => {
  const before = await nodeCount();
  const width = await page.evaluate(() => window.innerWidth);
  // The bar's centre is empty (wordmark left, picker right); y within BAR_H=36.
  await page.mouse.dblclick(Math.round(width / 2), 18);
  const menu = page.locator('[data-add-menu]');
  await expect(menu).toBeVisible(); // the press passed through the glass fill to the canvas
  expect(await nodeCount()).toBe(before); // not a direct spawn anymore (F7-2)
  await menu.locator('[role="menuitem"]').first().click();
  await expect.poll(nodeCount).toBe(before + 1);
});

// F1-1 / D4: the sans wordmark is Inter; the mono terminal face is untouched.
test('the wordmark renders in Inter while terminals keep the mono face (F1-1)', async () => {
  const word = page.getByRole('button', { name: /back to monitor setup/i }).locator('span').last();
  const sansFamily = await word.evaluate((el) => getComputedStyle(el).fontFamily);
  expect(sansFamily.toLowerCase()).toContain('inter');

  // A mono element (the monitor-count readout) must NOT have switched to Inter.
  const readout = page.locator('[role="status"]').first();
  const monoFamily = await readout.evaluate((el) => {
    // walk to the numeric value span which uses font.mono
    const value = el.querySelector('span:last-child') ?? el;
    return getComputedStyle(value).fontFamily;
  });
  expect(monoFamily.toLowerCase()).toContain('mono');
  expect(monoFamily.toLowerCase()).not.toContain('inter');
});
