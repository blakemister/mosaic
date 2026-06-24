import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import { screenToWorldPoint, type Camera, type Point } from '../../src/shared/geometry';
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

test('the Minimap overlay is drag-through on the 125% monitor (pan starts in its empty padding)', async () => {
  // Same lessons #13 cancellation surface as the shell bar, for the bottom-right
  // Minimap (F5). Its container is `pointerEvents:'none'` (a 10px padding) and only
  // the 180×120 box opts back in. A primary drag THROUGH that empty padding must
  // reach the canvas and start a pan — proving the overlay didn't solidify or inset
  // the surface. The bug only shows OFF identity scale, so this runs on the 125% M
  // window; at sf 1 a regressed solid slab would still pass.
  const page = pages.get('M')!;
  const canvasId = await page.evaluate(
    () => Object.values((window as unknown as DiagWindow).__canvasState!().assignments)[0],
  );
  // Pin a known camera so the pan delta is unambiguous.
  await page.evaluate((id) => {
    (window as unknown as DiagWindow).mosaic.canvas.dispatch({
      type: 'setCamera',
      canvasId: id as string,
      camera: { panX: 0, panY: 0, zoom: 1 },
    });
  }, canvasId);
  await expect.poll(() => page.evaluate(() => (window as unknown as DiagWindow).__diag!().camera.panX)).toBe(0);
  const panOf = (): Promise<number> =>
    page.evaluate(() => (window as unknown as DiagWindow).__diag!().camera.panX);

  const container = page.locator('[data-minimap-container]');
  const box = page.locator('[data-minimap]');
  const cbox = await container.boundingBox();
  const bbox = await box.boundingBox();
  if (!cbox || !bbox) throw new Error('minimap container/box did not render');

  // A point in the rightmost padding strip: inside the container, but past the box's
  // right edge (the box is inset by the 10px padding), so it lands on click-through
  // padding — NOT on the interactive box. Vertically centered on the box.
  const grabX = bbox.x + bbox.width + 4;
  const grabY = bbox.y + bbox.height / 2;
  expect(grabX, 'grab point must be past the box right edge (in the padding)').toBeGreaterThan(bbox.x + bbox.width);
  expect(grabX, 'grab point must still be inside the container').toBeLessThanOrEqual(cbox.x + cbox.width);

  const before = await panOf();
  await page.mouse.move(grabX, grabY);
  await page.mouse.down();
  await page.mouse.move(grabX - 120, grabY, { steps: 6 });
  await page.mouse.up();

  // The drag reached the canvas pan handler under the overlay → camera moved.
  await expect.poll(panOf).not.toBe(before);

  // Leave the shared camera at origin for any test appended after this one.
  await page.evaluate((id) => {
    (window as unknown as DiagWindow).mosaic.canvas.dispatch({
      type: 'setCamera', canvasId: id as string, camera: { panX: 0, panY: 0, zoom: 1 },
    });
  }, canvasId);
});

test('the AddMenu spawns at the DPI-correct frozen world point on the 125% monitor (F7, lessons #13)', async () => {
  // The AddMenu (F7) has no transparent-padding container to "drag through" — it's a
  // single panel. Its real non-1-DPI surface is the FROZEN SPAWN: the double-click world
  // point comes from screenToWorldPoint, which divides the CSS offset by scaleFactor.
  // add-menu.spec.ts pins this at sf 1 (where /scaleFactor is a no-op); a regression that
  // dropped /scaleFactor would pass every sf=1 test and only show OFF the identity scale
  // (lessons #13). On the 125% M window, picking Terminal must land the node at the
  // DPI-correct world point — and NOT where a dropped /scaleFactor would put it.
  const HEADER_H = 26; // CanvasView node header height (mirrors add-menu.spec.ts)
  const page = pages.get('M')!;
  const canvasId = await page.evaluate(
    () => Object.values((window as unknown as DiagWindow).__canvasState!().assignments)[0],
  );
  // Pan into empty world space so a mid-viewport double-click opens the menu on empty
  // canvas (the seeded term-M sits near world 40,40), at a known non-origin frame.
  await page.evaluate((id) => {
    (window as unknown as DiagWindow).mosaic.canvas.dispatch({
      type: 'setCamera',
      canvasId: id as string,
      camera: { panX: 50_000, panY: 50_000, zoom: 1 },
    });
  }, canvasId);
  await expect.poll(() => page.evaluate(() => (window as unknown as DiagWindow).__diag!().camera.panX)).toBe(50_000);

  const keysBefore = await page.evaluate(
    () => Object.keys((window as unknown as DiagWindow).__canvasState!().nodes),
  );
  const rect = await page.evaluate(() => {
    const el = document.getElementById('root')?.firstElementChild?.firstElementChild as HTMLElement;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  const d = await diagOf(page);
  expect(d.scaleFactor, 'this guard only means something at a non-1 scaleFactor').toBe(1.25);

  const cssX = rect.x + rect.width / 2;
  const cssY = rect.y + rect.height / 2;
  const local = { x: cssX - rect.x, y: cssY - rect.y };
  // DPI-correct expectation (the formula add-menu.spec.ts asserts at sf 1): the world
  // point, then F7's header-under-cursor offset.
  const world = screenToWorldPoint(local, d.camera, d.physicalOffset, d.scaleFactor);
  const want = { x: world.x - HEADER_H, y: world.y - HEADER_H / 2 };
  // The WRONG point a dropped /scaleFactor would produce (treat CSS px as physical).
  const naive = screenToWorldPoint(local, d.camera, d.physicalOffset, 1);
  const wrong = { x: naive.x - HEADER_H, y: naive.y - HEADER_H / 2 };
  expect(Math.abs(want.x - wrong.x), 'DPI-correct vs sf-dropped must be detectably apart').toBeGreaterThan(50);

  await page.mouse.dblclick(cssX, cssY);
  const menu = page.locator('[data-add-menu]');
  await expect(menu).toBeVisible();
  await page.locator('[data-add-menu] [role="menuitem"]').first().click();

  await expect
    .poll(() => page.evaluate(() => Object.keys((window as unknown as DiagWindow).__canvasState!().nodes).length))
    .toBe(keysBefore.length + 1);
  await expect(menu).toHaveCount(0);
  const keysAfter = await page.evaluate(
    () => Object.keys((window as unknown as DiagWindow).__canvasState!().nodes),
  );
  const newId = keysAfter.find((k) => !keysBefore.includes(k))!;
  const node = await page.evaluate((nid) => (window as unknown as DiagWindow).__canvasState!().nodes[nid], newId);
  if (!node) throw new Error('spawned node not found');
  // Lands at the DPI-correct frozen point…
  expect(Math.abs(node.x - want.x), `x ${node.x} vs DPI-correct ${want.x.toFixed(1)}`).toBeLessThan(1.5);
  expect(Math.abs(node.y - want.y), `y ${node.y} vs DPI-correct ${want.y.toFixed(1)}`).toBeLessThan(1.5);
  // …and NOT where a dropped /scaleFactor would put it (the off-identity proof).
  expect(Math.abs(node.x - wrong.x), 'must not match the sf-dropped spawn').toBeGreaterThan(50);

  // Cleanup: drop the spawned node and re-pin origin for any later-appended test.
  await page.evaluate((nid) => (window as unknown as DiagWindow).mosaic.canvas.dispatch({ type: 'removeNode', id: nid }), newId);
  await page.evaluate((id) => {
    (window as unknown as DiagWindow).mosaic.canvas.dispatch({
      type: 'setCamera', canvasId: id as string, camera: { panX: 0, panY: 0, zoom: 1 },
    });
  }, canvasId);
});
