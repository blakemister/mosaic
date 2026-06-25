import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import { screenToWorldPoint, type Camera, type Point } from '../../src/shared/geometry';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Feature 7 — double-clicking empty canvas opens a small "Add to canvas" menu
 * instead of spawning a node directly; picking `Terminal` spawns one at the
 * FROZEN double-click world point (offset so the header lands under the cursor).
 * These assert end-to-end through the mirrored `__canvasState` + the `__diag`
 * seam: open on empty double-click only, replaces the direct spawn, DPI-correct
 * frozen spawn, dismiss via Escape / empty-press (without blocking pan), item
 * pointerdown does not dismiss-then-pan, new node highest, z below the AppBar,
 * keyboard a11y, glass with a backdrop blur, and per-window isolation.
 */

const HEADER_H = 26; // CanvasView node header height
const NODE_W = 800;
const NODE_H = 480;

type Diag = { scaleFactor: number; physicalOffset: Point; camera: Camera; innerWidth: number; innerHeight: number };
type AddMenuWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __diag?: () => Diag;
  __terminals?: Record<string, () => string>;
};

const readCanvas = (page: Page): Promise<CanvasState> =>
  page.evaluate(() => (window as unknown as AddMenuWindow).__canvasState!());
const diagOf = (page: Page): Promise<Diag> => page.evaluate(() => (window as unknown as AddMenuWindow).__diag!());
const nodeCount = (page: Page): Promise<number> =>
  page.evaluate(() => Object.keys((window as unknown as AddMenuWindow).__canvasState!().nodes).length);
const nodeKeys = (page: Page): Promise<string[]> =>
  page.evaluate(() => Object.keys((window as unknown as AddMenuWindow).__canvasState!().nodes));

const canvasIdOf = async (page: Page): Promise<string> => {
  const id = Object.values((await readCanvas(page)).assignments)[0];
  if (!id) throw new Error('no canvas assigned to this window');
  return id;
};

const ownNodeId = async (page: Page): Promise<string> => {
  const displayId = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
  return `term-${displayId}`;
};

const setCamera = async (page: Page, canvasId: string, camera: Camera): Promise<void> => {
  await page.evaluate(
    ({ id, c }) => (window as unknown as AddMenuWindow).mosaic.canvas.dispatch({ type: 'setCamera', canvasId: id, camera: c }),
    { id: canvasId, c: camera },
  );
  await expect.poll(async () => (await readCanvas(page)).cameras[canvasId]?.zoom).toBe(camera.zoom);
};

/** The viewport container's on-screen rect (the empty-canvas double-click target). */
const containerRect = (page: Page): Promise<{ x: number; y: number; width: number; height: number }> =>
  page.evaluate(() => {
    // main.tsx renders <#root><div.root>[CanvasView viewport, AppBar, Minimap]</div></#root>,
    // so the viewport container useCamera binds to is the App root's first child.
    const el = document.getElementById('root')?.firstElementChild?.firstElementChild as HTMLElement;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });

const menu = (page: Page) => page.locator('[data-add-menu]');
const menuItem = (page: Page) => page.locator('[data-add-menu] [role="menuitem"]');

/** The world spawn point Mosaic computes for a viewport click at (cssX, cssY). */
const expectedSpawn = (cssX: number, cssY: number, rect: { x: number; y: number }, d: Diag): Point => {
  const world = screenToWorldPoint({ x: cssX - rect.x, y: cssY - rect.y }, d.camera, d.physicalOffset, d.scaleFactor);
  return { x: world.x - HEADER_H, y: world.y - HEADER_H / 2 };
};

// ── single window ────────────────────────────────────────────────────────────

test.describe('add-menu (single window)', () => {
  let app: ElectronApplication;
  let page: Page;
  let canvasId: string;

  test.beforeAll(async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-addmenu-'));
    app = await _electron.launch({
      args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
    });
    page = await app.firstWindow();
    await page.getByRole('button', { name: /Enter the workspace/ }).click();
    await page.waitForFunction(() => typeof (window as unknown as AddMenuWindow).__diag === 'function');
    canvasId = await canvasIdOf(page);
  });

  test.afterAll(async () => {
    await app?.close();
  });

  test.beforeEach(async () => {
    // Close any menu left open from a prior test.
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    // Remove every node SPAWNED by a prior test (keep only the seeded `term-*`),
    // so a mid-viewport double-click reliably lands on EMPTY canvas — otherwise a
    // node spawned at the click point would be the double-click target and the
    // empty-canvas guard would (correctly) refuse to open the menu.
    const seeded = await ownNodeId(page);
    const keys = await nodeKeys(page);
    for (const id of keys) {
      if (id === seeded) continue;
      await page.evaluate((nid) => (window as unknown as AddMenuWindow).mosaic.canvas.dispatch({ type: 'removeNode', id: nid }), id);
    }
    // Pan into empty world space (the seeded node sits near world 40,40) so the
    // mid-viewport double-click is over empty canvas at a known non-origin frame.
    await setCamera(page, canvasId, { panX: 50_000, panY: 50_000, zoom: 1 });
    await expect.poll(() => nodeKeys(page)).toEqual([seeded]);
  });

  test('double-click empty canvas OPENS the menu and spawns NOTHING yet (F7-1/F7-2)', async () => {
    const before = await nodeCount(page);
    const rect = await containerRect(page);
    await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(menu(page)).toBeVisible();
    // The direct spawn is replaced: node count is unchanged until Terminal is picked.
    await page.waitForTimeout(120);
    expect(await nodeCount(page)).toBe(before);
  });

  test('picking Terminal spawns ONE node at the frozen DPI-correct world point (F7-2/F7-4/F7-6)', async () => {
    const before = await nodeCount(page);
    const beforeKeys = await nodeKeys(page);
    const rect = await containerRect(page);
    const d = await diagOf(page);
    const cssX = rect.x + rect.width / 2;
    const cssY = rect.y + rect.height / 2;
    const want = expectedSpawn(cssX, cssY, rect, d);

    await page.mouse.dblclick(cssX, cssY);
    await expect(menu(page)).toBeVisible();
    await menuItem(page).first().click();

    await expect.poll(() => nodeCount(page)).toBe(before + 1);
    await expect(menu(page)).toHaveCount(0); // closed after the pick
    const after = await nodeKeys(page);
    const newId = after.find((k) => !beforeKeys.includes(k))!;
    const node = (await readCanvas(page)).nodes[newId]!;
    expect(node.x).toBeCloseTo(want.x, 1);
    expect(node.y).toBeCloseTo(want.y, 1);
    expect(node.width).toBe(NODE_W);
    expect(node.height).toBe(NODE_H);
    // New node is LAST in insertion order → highest under F4's paint order (F7-10).
    expect(after[after.length - 1]).toBe(newId);
  });

  test('the spawn point is FROZEN: panning between open and pick does not move it (F7-5)', async () => {
    const beforeKeys = await nodeKeys(page);
    const rect = await containerRect(page);
    const d = await diagOf(page);
    const cssX = rect.x + rect.width / 2;
    const cssY = rect.y + rect.height / 2;
    const want = expectedSpawn(cssX, cssY, rect, d); // computed at the double-click moment

    await page.mouse.dblclick(cssX, cssY);
    await expect(menu(page)).toBeVisible();
    // Pan the camera AFTER the menu is open but BEFORE the pick.
    await setCamera(page, canvasId, { panX: 51_234, panY: 49_876, zoom: 1 });
    await menuItem(page).first().click();

    await expect.poll(() => nodeKeys(page).then((k) => k.length)).toBe(beforeKeys.length + 1);
    const after = await nodeKeys(page);
    const newId = after.find((k) => !beforeKeys.includes(k))!;
    const node = (await readCanvas(page)).nodes[newId]!;
    // The node lands at the double-click-moment world point, NOT the post-pan one.
    expect(node.x).toBeCloseTo(want.x, 1);
    expect(node.y).toBeCloseTo(want.y, 1);
  });

  test('Escape dismisses the menu and spawns nothing (F7-7)', async () => {
    const before = await nodeCount(page);
    const rect = await containerRect(page);
    await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(menu(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await page.waitForTimeout(80);
    expect(await nodeCount(page)).toBe(before);
  });

  test('a press on empty canvas dismisses the menu AND still pans (F7-8)', async () => {
    const rect = await containerRect(page);
    await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(menu(page)).toBeVisible();
    const panBefore = (await readCanvas(page)).cameras[canvasId]!.panX;

    // Press on empty canvas WELL AWAY from the menu, then drag → dismiss + pan.
    const px = rect.x + rect.width * 0.2;
    const py = rect.y + rect.height * 0.7;
    await page.mouse.move(px, py);
    await page.mouse.down();
    await page.mouse.move(px - 160, py, { steps: 6 });
    await page.mouse.up();

    await expect(menu(page)).toHaveCount(0); // dismissed
    await expect.poll(async () => (await readCanvas(page)).cameras[canvasId]!.panX).not.toBe(panBefore); // panned
  });

  test('pressing a menu item does not dismiss-then-pan; the menu survives to spawn (F7-9)', async () => {
    const before = await nodeCount(page);
    const rect = await containerRect(page);
    await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(menu(page)).toBeVisible();
    const panBefore = (await readCanvas(page)).cameras[canvasId]!.panX;

    // Press DOWN on the item, drag a little, then release — the item's
    // stopPropagation must keep the capture-phase dismiss-then-pan gate from
    // firing, so no pan starts and the menu survives until the click resolves.
    const item = menuItem(page).first();
    const box = await item.boundingBox();
    if (!box) throw new Error('menu item has no bounding box');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 30, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();

    // No pan started from interacting with the menu.
    expect((await readCanvas(page)).cameras[canvasId]!.panX).toBe(panBefore);
    // The menu was not dismissed by its own pointerdown; a plain click now spawns.
    if ((await menu(page).count()) > 0) {
      await item.click();
    }
    await expect.poll(() => nodeCount(page)).toBe(before + 1);
  });

  test('a second double-click MOVES the single menu — no second panel (F7-12)', async () => {
    const rect = await containerRect(page);
    await page.mouse.dblclick(rect.x + rect.width * 0.4, rect.y + rect.height * 0.4);
    await expect(menu(page)).toHaveCount(1);
    const firstLeft = await menu(page).evaluate((el) => (el as HTMLElement).style.left);

    await page.mouse.dblclick(rect.x + rect.width * 0.6, rect.y + rect.height * 0.6);
    await expect(menu(page)).toHaveCount(1); // still exactly one panel
    const secondLeft = await menu(page).evaluate((el) => (el as HTMLElement).style.left);
    expect(secondLeft).not.toBe(firstLeft); // it moved to the new cursor
    await page.keyboard.press('Escape');
  });

  test('menu z-index is below the AppBar (no z-index:99999) and glass has a backdrop blur (F7-11/F7-13)', async () => {
    const rect = await containerRect(page);
    await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(menu(page)).toBeVisible();

    const styles = await menu(page).evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        zIndex: cs.zIndex,
        backdrop: cs.backdropFilter,
        webkitBackdrop: (cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter ?? '',
      };
    });
    expect(Number(styles.zIndex)).toBe(20);
    expect(Number(styles.zIndex)).toBeLessThan(30); // strictly below the AppBar
    const backdrop = styles.backdrop && styles.backdrop !== 'none' ? styles.backdrop : styles.webkitBackdrop;
    expect(backdrop).toContain('blur(');

    // The AppBar remains hittable above the menu region (chrome-always-on-top).
    const lockPE = await page
      .getByRole('button', { name: /Lock the view|Unlock/ })
      .evaluate((el) => getComputedStyle(el).pointerEvents);
    expect(lockPE).toBe('auto');
    await page.keyboard.press('Escape');
  });

  test('keyboard a11y: opens with role=menu, focuses the first item, Arrow nav + Enter spawns (F7-16/F7-17)', async () => {
    const before = await nodeCount(page);
    const rect = await containerRect(page);
    await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(menu(page)).toHaveAttribute('role', 'menu');
    await expect(menu(page)).toHaveAttribute('aria-label', 'Add to canvas');

    // The first item is focused on open.
    const focusedRole = await page.evaluate(() => document.activeElement?.getAttribute('role'));
    expect(focusedRole).toBe('menuitem');

    // ArrowDown moves to the next item (Terminal → Browser); Enter activates the
    // focused item, spawning exactly one node.
    await page.keyboard.press('ArrowDown');
    await expect(menuItem(page).nth(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => nodeCount(page)).toBe(before + 1);
    await expect(menu(page)).toHaveCount(0);
  });

  test('a double-click on a node does NOT open the menu (F7-1)', async () => {
    // Reset to origin so the seeded node is visible/hittable.
    await setCamera(page, canvasId, { panX: 0, panY: 0, zoom: 1 });
    const nodeId = await ownNodeId(page);
    await page.waitForFunction(
      (id) => typeof (window as unknown as AddMenuWindow).__terminals?.[id] === 'function',
      nodeId,
    );
    const before = await nodeCount(page);
    const header = page.locator(`[data-node-id="${nodeId}"] > div`).first();
    const box = await header.boundingBox();
    if (!box) throw new Error('node header has no bounding box');
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(120);
    await expect(menu(page)).toHaveCount(0); // a node double-click opens nothing
    expect(await nodeCount(page)).toBe(before); // and spawns nothing
  });
});

// ── cross-window: the menu is per-window; the spawn fans out (F7-12) ──────────

const DISPLAYS = [
  { id: 'L', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
  { id: 'R', bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
];

test.describe('add-menu (per-window, cross-window spawn)', () => {
  let app: ElectronApplication;
  const pages = new Map<string, Page>();

  test.beforeAll(async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-addmenu-multi-'));
    app = await _electron.launch({
      args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
      env: { ...process.env, MOSAIC_FAKE_DISPLAYS: JSON.stringify(DISPLAYS) },
    });
    await expect.poll(() => app.windows().length).toBe(2);
    for (const p of app.windows()) {
      const id = await p.evaluate(() => new URLSearchParams(location.search).get('displayId'));
      if (id) pages.set(id, p);
    }
    expect([...pages.keys()].sort()).toEqual(['L', 'R']);
    await pages.get('L')!.getByRole('button', { name: /Enter the workspace/ }).click();
    for (const p of pages.values()) {
      await p.waitForFunction(() => typeof (window as unknown as AddMenuWindow).__diag === 'function');
    }
  });

  test.afterAll(async () => {
    await app?.close();
  });

  test('double-click in window L shows the menu only in L; the picked node broadcasts to R (F7-12)', async () => {
    const L = pages.get('L')!;
    const R = pages.get('R')!;
    const canvasId = (await readCanvas(L)).assignments.L;
    expect(canvasId).toBeTruthy();
    expect((await readCanvas(L)).assignments.R).toBe(canvasId); // L and R share one canvas

    await setCamera(L, canvasId!, { panX: 50_000, panY: 50_000, zoom: 1 });
    const before = await nodeCount(L);
    const rect = await containerRect(L);
    await L.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2);

    // The menu renders ONLY in window L; window R shows nothing (local useState).
    await expect(menu(L)).toBeVisible();
    await expect(menu(R)).toHaveCount(0);

    // Pick Terminal in L → the spawned node fans out to R via the Scene broadcast.
    await menuItem(L).first().click();
    await expect.poll(() => nodeCount(L)).toBe(before + 1);
    await expect.poll(() => nodeCount(R)).toBe(before + 1); // R received the node
    await expect(menu(R)).toHaveCount(0); // but never showed a menu
  });
});
