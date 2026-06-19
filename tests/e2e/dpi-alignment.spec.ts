import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { Camera, Point } from '../../src/shared/geometry';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Reproduces Blake's real 3-monitor rig on a single-display box via the
 * MOSAIC_FAKE_DISPLAYS injection hook, then proves the mixed-DPI plane is
 * continuous and uniform-physical-size by measuring where the seeded terminal on
 * each window ACTUALLY renders.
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

type Diag = { scaleFactor: number; physicalOffset: Point; camera: Camera; innerWidth: number; innerHeight: number };
type DiagWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __diag?: () => Diag;
};

let app: ElectronApplication;
const pages = new Map<string, Page>();

const diagOf = (page: Page): Promise<Diag> => page.evaluate(() => (window as unknown as DiagWindow).__diag!());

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

  // X offsets count PHYSICAL widths (bezel 0): L=0, M=1920, R=1920+1920.
  expect(L.physicalOffset.x).toBeCloseTo(0, 3);
  expect(M.physicalOffset.x).toBeCloseTo(1920, 3);
  expect(R.physicalOffset.x).toBeCloseTo(3840, 3);

  // Y offsets are the Windows vertical arrangement: the left monitor sits 283px
  // higher, so the other two carry +283 (faithful to the OS layout, not a bug).
  expect(L.physicalOffset.y).toBeCloseTo(0, 3);
  expect(M.physicalOffset.y).toBeCloseTo(283, 3);
  expect(R.physicalOffset.y).toBeCloseTo(283, 3);
});

test('every monitor renders the canvas continuous and at uniform physical size', async () => {
  // Each window's seeded terminal sits at a known world point. Convert its
  // rendered CSS rect into the shared physical "desk" frame:
  //   deskX = cssX · scaleFactor + physicalOffset.x
  // The transform guarantees that equals the node's world x on EVERY monitor — so
  // if the plane is continuous (and the same physical size), the node on each of
  // the three windows lands exactly at its world x, across the 125% seam too.
  const samples: { id: string; deskX: number; worldX: number; physWidth: number; worldWidth: number; zoom: number }[] = [];

  for (const [id, page] of pages) {
    const d = await diagOf(page);
    const nodeId = `term-${id}`;
    const node = await page.evaluate(
      (nid) => (window as unknown as DiagWindow).__canvasState!().nodes[nid],
      nodeId,
    );
    const box = await page.locator(`[data-node-id="${nodeId}"]`).boundingBox();
    if (!box || !node) throw new Error(`${nodeId} did not render on its window`);
    samples.push({
      id,
      deskX: box.x * d.scaleFactor + d.physicalOffset.x,
      worldX: node.x,
      physWidth: box.width * d.scaleFactor,
      worldWidth: node.width,
      zoom: d.camera.zoom,
    });
  }

  expect(samples.map((s) => s.id).sort()).toEqual(['L', 'M', 'R']);
  for (const s of samples) {
    // Continuity: world x → the same desk position on every monitor.
    expect(Math.abs(s.deskX - s.worldX), `${s.id}: desk ${s.deskX.toFixed(1)} vs world ${s.worldX}`).toBeLessThan(2);
    // Uniform physical size: identical physical width on every monitor (the few-px
    // slack absorbs the node's 1px border, which the bounding box includes — a real
    // DPI scaling error would be hundreds of px, not single digits).
    expect(Math.abs(s.physWidth - s.worldWidth * s.zoom), `${s.id}: width ${s.physWidth.toFixed(1)}`).toBeLessThan(4);
  }
});

test('captures a screenshot of each monitor for visual inspection', async () => {
  for (const [id, page] of pages) {
    await page.screenshot({ path: test.info().outputPath(`monitor-${id}.png`) });
  }
});

test('a node header under the shell bar on the 125% monitor stays grabbable', async () => {
  // The shell bar overlays the canvas, and on the 125% monitor the seeded node
  // renders at CSS y = 40/scaleFactor = 32, so its draggable header's top sits
  // UNDER the 36px bar. The bar's fill is pointer-transparent, so a pointerdown
  // there must still reach the header and start a drag — if the bar ever stole
  // those events again, the affordance would silently vanish at high DPI.
  const page = pages.get('M')!;
  const nodeId = 'term-M';
  const xOf = (): Promise<number> =>
    page.evaluate((id) => (window as unknown as DiagWindow).__canvasState!().nodes[id]?.x ?? 0, nodeId);

  const header = page.locator(`[data-node-id="${nodeId}"] > div`).first();
  const box = await header.boundingBox();
  if (!box) throw new Error('term-M header has no bounding box');
  expect(box.y, 'header top must be under the 36px bar for this test to mean anything').toBeLessThan(36);

  const before = await xOf();
  // Grab near the header's right end (clear of the brand/strip on the left and the
  // picker on the right) but only ~2px down — still beneath the bar.
  const grabX = box.x + box.width - 40;
  const grabY = box.y + 2;
  await page.mouse.move(grabX, grabY);
  await page.mouse.down();
  await page.mouse.move(grabX + 120, grabY, { steps: 6 });
  await page.mouse.up();

  await expect.poll(xOf).toBeGreaterThan(before);
});
