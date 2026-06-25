import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasNode, CanvasState } from '../../src/shared/canvas';
import type { Camera } from '../../src/shared/geometry';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Feature 5 — the bottom-corner minimap. Display-only v1: a frosted panel showing
 * faint display-bounds outlines, one marker per terminal, and a bright rect for
 * what THIS window is looking at. Driven through the existing `__canvasState`
 * mirror + `mosaic.canvas.dispatch` seams (as in dpi-alignment / ctrl-zoom).
 *
 * Pinned to ONE injected display (MOSAIC_FAKE_DISPLAYS) so the geometry is
 * deterministic on any box — the real machine may have several monitors, which
 * makes raw screen-coordinate clicks land on chrome.
 *
 * Covers: present once assigned (F5-AC8), one marker per node tracking the node
 * set (F5-AC5), the viewport rect tracks the camera — zoom in → it shrinks
 * (F5-AC4), the overlay is click-through outside the box so a double-click still
 * spawns (F5-AC7), and the box is glass + bottom-right (F5-AC9).
 */

const DISPLAYS = [{ id: 'A', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }];

type MinimapWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
};

const readCanvas = (page: Page): Promise<CanvasState> =>
  page.evaluate(() => (window as unknown as MinimapWindow).__canvasState!());

const nodeCount = (page: Page): Promise<number> =>
  page.evaluate(() => Object.keys((window as unknown as MinimapWindow).__canvasState!().nodes).length);

const markerCount = (page: Page): Promise<number> => page.locator('[data-minimap-node]').count();

const canvasIdOf = async (page: Page): Promise<string> => {
  const id = Object.values((await readCanvas(page)).assignments)[0];
  if (!id) throw new Error('no canvas assigned to this window');
  return id;
};

const setCamera = async (page: Page, canvasId: string, camera: Camera): Promise<void> => {
  await page.evaluate(
    ({ id, c }) => (window as unknown as MinimapWindow).mosaic.canvas.dispatch({ type: 'setCamera', canvasId: id, camera: c }),
    { id: canvasId, c: camera },
  );
  await expect.poll(async () => (await readCanvas(page)).cameras[canvasId]?.zoom).toBeCloseTo(camera.zoom, 5);
};

const addNode = async (page: Page, node: CanvasNode): Promise<void> => {
  await page.evaluate((n) => (window as unknown as MinimapWindow).mosaic.canvas.dispatch({ type: 'addNode', node: n }), node);
  await expect.poll(async () => Boolean((await readCanvas(page)).nodes[node.id])).toBe(true);
};

const removeNode = async (page: Page, id: string): Promise<void> => {
  await page.evaluate((nid) => (window as unknown as MinimapWindow).mosaic.canvas.dispatch({ type: 'removeNode', id: nid }), id);
  await expect.poll(async () => Boolean((await readCanvas(page)).nodes[id])).toBe(false);
};

const viewportArea = async (page: Page): Promise<number> => {
  const r = await page.locator('[data-minimap-viewport]').boundingBox();
  if (!r) throw new Error('no minimap viewport rect');
  return r.width * r.height;
};

let app: ElectronApplication;
let page: Page;
let canvasId: string;

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-minimap-'));
  app = await _electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
    env: { ...process.env, MOSAIC_FAKE_DISPLAYS: JSON.stringify(DISPLAYS) },
  });
  await expect.poll(() => app.windows().length).toBe(1);
  page = await app.firstWindow();
});

test.afterAll(async () => {
  await app?.close();
});

// F5-AC8: the minimap is absent on the launch screen (display "unassigned" in the
// rendered view) and present once the workspace is entered.
test('the minimap is absent on the launch screen and present once entered (F5-AC8)', async () => {
  await expect(page.locator('[data-minimap]')).toHaveCount(0);

  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  await page.waitForFunction(() => typeof (window as unknown as MinimapWindow).__canvasState === 'function');

  await expect(page.locator('[data-minimap]')).toHaveCount(1);
  canvasId = await canvasIdOf(page);
  await setCamera(page, canvasId, { panX: 0, panY: 0, zoom: 1 });
});

// F5-AC9: the box is a glass panel (non-zero backdrop blur + a sheen background)
// anchored bottom-right, with no collapse control (always visible, F5-D5).
test('the map box is a bottom-right glass panel with no collapse control (F5-AC9)', async () => {
  const box = page.locator('[data-minimap]');
  const styles = await box.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      backdrop: cs.backdropFilter,
      webkitBackdrop: (cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter ?? '',
      background: cs.backgroundImage, // baked sheen gradient over the translucent fill
    };
  });
  const backdrop = styles.backdrop && styles.backdrop !== 'none' ? styles.backdrop : styles.webkitBackdrop;
  expect(backdrop).toContain('blur(');
  expect(styles.background).toContain('gradient'); // the glass sheen, not a flat fill

  const win = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const rect = await box.boundingBox();
  if (!rect) throw new Error('minimap box has no bounding box');
  expect(win.w - (rect.x + rect.width)).toBeLessThan(20); // hugs the right edge (within container pad)
  expect(win.h - (rect.y + rect.height)).toBeLessThan(20); // and the bottom edge
  expect(await box.locator('button').count()).toBe(0); // no collapse/hide control
});

// F5-AC5: one marker per node — the marker count tracks the live node set across
// add and remove. Driven via the addNode/removeNode mirror so it is independent
// of the seeded-node layout.
test('one marker per node — markers track the node set 1:1 across add/remove (F5-AC5)', async () => {
  const before = await nodeCount(page);
  await expect.poll(() => markerCount(page)).toBe(before); // markers already match the seeded nodes

  await addNode(page, { kind: 'terminal', id: 'mm-1', canvasId, x: 4000, y: 200, width: 800, height: 480, ptyId: 'mm-1' });
  await expect.poll(() => markerCount(page)).toBe(before + 1);

  await addNode(page, { kind: 'terminal', id: 'mm-2', canvasId, x: 5200, y: 900, width: 800, height: 480, ptyId: 'mm-2' });
  await expect.poll(() => markerCount(page)).toBe(before + 2);

  await removeNode(page, 'mm-1');
  await expect.poll(() => markerCount(page)).toBe(before + 1);
  await removeNode(page, 'mm-2');
  await expect.poll(() => markerCount(page)).toBe(before);
});

// F5-AC4: the bright viewport rect tracks the camera — zooming in shrinks the
// visible world region, so its projected rect on the map gets smaller.
test('the viewport rect shrinks when the camera zooms in (F5-AC4)', async () => {
  await setCamera(page, canvasId, { panX: 0, panY: 0, zoom: 1 });
  const areaAt1 = await viewportArea(page);

  await setCamera(page, canvasId, { panX: 0, panY: 0, zoom: 4 });
  await expect.poll(() => viewportArea(page)).toBeLessThan(areaAt1 - 1); // strictly smaller area

  await setCamera(page, canvasId, { panX: 0, panY: 0, zoom: 1 }); // restore
});

// F5-AC7 (+ F7): the overlay container is click-through (only the box opts in) —
// a double-click on empty canvas OUTSIDE the box still reaches the canvas, which
// now opens the F7 add-menu (the double-click no longer spawns directly, F7-D1);
// picking Terminal spawns. Pan into empty world space first so the whole window is
// empty canvas, then click the bottom-left (clear of the AppBar and the map box).
test('a double-click outside the map box reaches the canvas (overlay click-through) → add-menu → spawn (F5-AC7 / F7)', async () => {
  // The container itself is pointer-transparent.
  const containerPE = await page
    .locator('[data-minimap-container]')
    .evaluate((el) => getComputedStyle(el).pointerEvents);
  expect(containerPE).toBe('none');

  await setCamera(page, canvasId, { panX: 100_000, panY: 100_000, zoom: 1 }); // empty world region
  const keysBefore = await page.evaluate(() => Object.keys((window as unknown as MinimapWindow).__canvasState!().nodes));
  const before = keysBefore.length;
  const win = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  // Bottom-left: below the 36px bar, far from the bottom-right map box.
  await page.mouse.dblclick(Math.round(win.w * 0.18), Math.round(win.h * 0.82));
  const menu = page.locator('[data-add-menu]');
  await expect(menu).toBeVisible(); // the press reached the canvas through the click-through overlay
  expect(await nodeCount(page)).toBe(before); // not a direct spawn (F7-2)
  await menu.locator('[role="menuitem"]').first().click();
  await expect.poll(() => nodeCount(page)).toBe(before + 1);

  // Remove the node spawned ~world 100k so it can't blow up a later test's minimap
  // fit span (the click-to-recenter test below clicks a marker — a huge span makes
  // that pixel-imprecise). Leaving spawned nodes around is a real cross-test leak.
  const newId = (
    await page.evaluate(() => Object.keys((window as unknown as MinimapWindow).__canvasState!().nodes))
  ).find((k) => !keysBefore.includes(k));
  if (newId) await removeNode(page, newId);
  await setCamera(page, canvasId, { panX: 0, panY: 0, zoom: 1 }); // restore
});

// Click-to-recenter: clicking a node's marker inside the box pans this window's
// camera so that node lands near the screen center. A far-out node is off-center
// at the origin camera; one click on its marker brings it home.
test('clicking a node marker recenters this window on that node', async () => {
  await setCamera(page, canvasId, { panX: 0, panY: 0, zoom: 1 });
  await addNode(page, { kind: 'terminal', id: 'mm-rc', canvasId, x: 5000, y: 3000, width: 800, height: 480, ptyId: 'mm-rc' });

  const node = page.locator('[data-node-id="mm-rc"]');
  const win = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const distFromCenter = async (): Promise<number> => {
    const b = await node.boundingBox();
    if (!b) return Number.POSITIVE_INFINITY; // far off-screen / not laid out
    return Math.hypot(b.x + b.width / 2 - win.w / 2, b.y + b.height / 2 - win.h / 2);
  };
  const before = await distFromCenter();
  expect(before, 'the far node must start well off-center').toBeGreaterThan(400);

  // Click the node's marker on the minimap → recenter this window on it.
  await page.locator('[data-minimap-node="mm-rc"]').click();

  // The node now sits near the window center.
  await expect.poll(distFromCenter).toBeLessThan(260);

  await removeNode(page, 'mm-rc');
  await setCamera(page, canvasId, { panX: 0, panY: 0, zoom: 1 }); // restore
});
