import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState, DisplayView } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Reproduces Blake's real 3-monitor rig on a single-display CI box via the
 * MOSAIC_FAKE_DISPLAYS injection hook, then proves the mixed-DPI plane is
 * continuous and uniform-physical-size by measuring where each world tick
 * ACTUALLY renders in every window.
 *
 * Left 1920@100% (mounted 283px higher), Middle 1536 DIP @125% (=1920 physical,
 * primary), Right 1920@100%. The middle monitor's 125% scale is the case that
 * was drawing content 25% oversized and ~380px out of alignment.
 */
const DISPLAYS = [
  { id: 'L', bounds: { x: -1920, y: -283, width: 1920, height: 1080 }, scaleFactor: 1 },
  { id: 'M', bounds: { x: 0, y: 0, width: 1536, height: 960 }, scaleFactor: 1.25 },
  { id: 'R', bounds: { x: 1536, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
];

type DiagWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __diag?: () => DisplayView & { bezelPx: number; innerWidth: number; innerHeight: number };
};

let app: ElectronApplication;
const pages = new Map<string, Page>();

const diagOf = (page: Page) => page.evaluate(() => (window as unknown as DiagWindow).__diag!());

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-dpi-e2e-'));
  app = await _electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
    env: { ...process.env, MOSAIC_FAKE_DISPLAYS: JSON.stringify(DISPLAYS) },
  });

  // Three injected monitors → three windows. Map each by its ?displayId=.
  await expect.poll(() => app.windows().length).toBe(3);
  for (const page of app.windows()) {
    const id = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
    if (id) pages.set(id, page);
  }
  expect([...pages.keys()].sort()).toEqual(['L', 'M', 'R']);

  // Enter the workspace once — setEntered broadcasts to every window.
  const first = pages.get('M')!;
  await first.getByRole('button', { name: /Enter the workspace/ }).click();
  for (const page of pages.values()) {
    await page.waitForFunction(() => typeof (window as unknown as DiagWindow).__diag === 'function');
  }

  // Pin a known camera (pan 0, zoom 1) on the shared canvas for exact measurement.
  const canvasId = await first.evaluate(
    () => Object.values((window as unknown as DiagWindow).__canvasState!().assignments)[0],
  );
  await first.evaluate((id) => {
    (window as unknown as DiagWindow).mosaic.canvas.dispatch({
      type: 'setCamera',
      canvasId: id as string,
      camera: { panX: 0, panY: 0, zoom: 1 },
    });
  }, canvasId);
  await expect.poll(() => first.evaluate(() => (window as unknown as DiagWindow).__diag!().camera.zoom)).toBe(1);
});

test.afterAll(async () => {
  await app?.close();
});

test('each window reports its injected scaleFactor and the expected physical offset', async () => {
  const L = await diagOf(pages.get('L')!);
  const M = await diagOf(pages.get('M')!);
  const R = await diagOf(pages.get('R')!);

  expect(L.scaleFactor).toBe(1);
  expect(M.scaleFactor).toBe(1.25);
  expect(R.scaleFactor).toBe(1);

  // X offsets count PHYSICAL widths: L=0, M=1920+50 bezel, R=1920+1920+100 bezel.
  expect(L.physicalOffset.x).toBeCloseTo(0, 3);
  expect(M.physicalOffset.x).toBeCloseTo(1970, 3);
  expect(R.physicalOffset.x).toBeCloseTo(3940, 3);

  // Y offsets are the Windows vertical arrangement: the left monitor sits 283px
  // higher, so the other two carry +283. This is faithful to the OS layout — it
  // is NOT a bug; align the monitor in Windows (or level the tops) to remove it.
  expect(L.physicalOffset.y).toBeCloseTo(0, 3);
  expect(M.physicalOffset.y).toBeCloseTo(283, 3);
  expect(R.physicalOffset.y).toBeCloseTo(283, 3);
});

test('every world tick across all three windows collapses onto one continuous, uniform line', async () => {
  // For a tick at world X rendered at CSS x on monitor M, its position in the
  // shared physical "desk" frame is  cssX · scaleFactor + physicalOffset.x.
  // The transform guarantees that equals (X − panX) · zoom for EVERY monitor — so
  // if the plane is continuous and the same physical size everywhere, every
  // measured tick on every window lands on the single line deskX = X (pan 0, zoom 1).
  const samples: { id: string; worldX: number; deskX: number }[] = [];

  for (const [id, page] of pages) {
    const d = await diagOf(page);
    const ticks = page.locator('[data-world-x]');
    const n = await ticks.count();
    for (let i = 0; i < n; i += 1) {
      const tick = ticks.nth(i);
      const worldX = Number(await tick.getAttribute('data-world-x'));
      const box = await tick.boundingBox();
      if (!box || box.x < 0 || box.x > d.innerWidth) continue; // only ticks visible in this window
      const deskX = box.x * d.scaleFactor + d.physicalOffset.x;
      samples.push({ id, worldX, deskX });
    }
  }

  // Need ticks measured on all three windows, or the test proves nothing.
  expect(new Set(samples.map((s) => s.id))).toEqual(new Set(['L', 'M', 'R']));
  expect(samples.length).toBeGreaterThanOrEqual(5);

  // Continuity + uniform scale: deskX must equal worldX (pan 0, zoom 1) within a
  // couple px of measurement noise — across the DPI seam, on the 125% monitor too.
  for (const s of samples) {
    expect(Math.abs(s.deskX - s.worldX), `${s.id} tick ${s.worldX}: desk ${s.deskX.toFixed(1)}`).toBeLessThan(2);
  }
});

test('captures a screenshot of each monitor for visual inspection', async () => {
  for (const [id, page] of pages) {
    await page.screenshot({ path: test.info().outputPath(`monitor-${id}.png`) });
  }
});
