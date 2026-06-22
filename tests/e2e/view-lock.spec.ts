import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { Camera, Point } from '../../src/shared/geometry';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Feature 6 — view lock (the "default desktop" toggle, master gate).
 *
 * Drives the REAL AppBar lock toggle (not a back-door setLocked), then proves:
 *  - locked ⇒ pan/zoom/spawn/node-drag are all suppressed (criteria 6–9),
 *  - locking snaps the camera to DEFAULT_CAMERA and unlocking restores the exact
 *    pre-lock camera (criterion 14),
 *  - unlock restores pan/zoom (criterion 13),
 *  - lock is GLOBAL — a toggle in one window suppresses pan in another (criterion 12),
 *  - terminals stay typeable while locked (criterion 10).
 *
 * Two fake monitors on one shared canvas reproduce the global-broadcast case on a
 * single-display box (the MOSAIC_FAKE_DISPLAYS injection hook, as in dpi-alignment).
 */
const DISPLAYS = [
  { id: 'A', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
  { id: 'B', bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
];

type Diag = { scaleFactor: number; physicalOffset: Point; camera: Camera; innerWidth: number; innerHeight: number };
type LockWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __diag?: () => Diag;
  __terminals?: Record<string, () => string>;
};

let app: ElectronApplication;
const pages = new Map<string, Page>();

const diagOf = (page: Page): Promise<Diag> => page.evaluate(() => (window as unknown as LockWindow).__diag!());
const cameraOf = (page: Page): Promise<Camera> => page.evaluate(() => (window as unknown as LockWindow).__diag!().camera);
const nodeCount = (page: Page): Promise<number> =>
  page.evaluate(() => Object.keys((window as unknown as LockWindow).__canvasState!().nodes).length);
const lockButton = (page: Page) => page.getByRole('button', { name: /Lock the view|Unlock/ });

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-lock-e2e-'));
  app = await _electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
    env: { ...process.env, MOSAIC_FAKE_DISPLAYS: JSON.stringify(DISPLAYS) },
  });

  await expect.poll(() => app.windows().length).toBe(2);
  for (const page of app.windows()) {
    const id = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
    if (id) pages.set(id, page);
  }
  expect([...pages.keys()].sort()).toEqual(['A', 'B']);

  // Enter the workspace once — setEntered broadcasts to every window.
  const first = pages.get('A')!;
  await first.getByRole('button', { name: /Enter the workspace/ }).click();
  for (const page of pages.values()) {
    await page.waitForFunction(() => typeof (window as unknown as LockWindow).__diag === 'function');
  }
});

test.afterAll(async () => {
  await app?.close();
});

/** Always leave the suite unlocked between tests so each starts from a clean state. */
test.afterEach(async () => {
  for (const page of pages.values()) {
    const pressed = await lockButton(page).getAttribute('aria-pressed');
    if (pressed === 'true') await lockButton(page).click();
  }
  // Settle back to unlocked everywhere before the next test.
  for (const page of pages.values()) {
    await expect(lockButton(page)).toHaveAttribute('aria-pressed', 'false');
  }
});

test('locking suppresses pan, zoom, spawn, and node drag (criteria 6–9)', async () => {
  const page = pages.get('A')!;
  const canvasId = await page.evaluate(() => Object.values((window as unknown as LockWindow).__canvasState!().assignments)[0]);

  // Pan/zoom to a non-trivial camera FIRST so the lock-snap is observable.
  await page.evaluate((id) => {
    (window as unknown as LockWindow).mosaic.canvas.dispatch({
      type: 'setCamera',
      canvasId: id as string,
      camera: { panX: 200, panY: 120, zoom: 1.5 },
    });
  }, canvasId);
  await expect.poll(() => cameraOf(page).then((c) => c.zoom)).toBe(1.5);

  // Lock via the real toggle.
  await lockButton(page).click();
  await expect(lockButton(page)).toHaveAttribute('aria-pressed', 'true');
  // Criterion 14 (lock half): camera snaps to DEFAULT_CAMERA.
  await expect.poll(() => cameraOf(page)).toEqual({ panX: 0, panY: 0, zoom: 1 });

  const lockedCamera = await cameraOf(page);
  const beforeNodes = await nodeCount(page);

  // (a) Wheel over the canvas — zoom suppressed.
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, -240);
  await page.waitForTimeout(120);
  expect(await cameraOf(page)).toEqual(lockedCamera);

  // (b) Drag empty canvas — pan suppressed.
  await page.mouse.move(500, 500);
  await page.mouse.down();
  await page.mouse.move(300, 500, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  expect(await cameraOf(page)).toEqual(lockedCamera);

  // (c) Double-click empty canvas — spawn suppressed.
  await page.mouse.dblclick(600, 500);
  await page.waitForTimeout(120);
  expect(await nodeCount(page)).toBe(beforeNodes);

  // (d) Node-header drag — node x/y unchanged.
  const nodeId = 'term-A';
  const xy = (): Promise<{ x: number; y: number }> =>
    page.evaluate((id) => {
      const n = (window as unknown as LockWindow).__canvasState!().nodes[id];
      return { x: n.x, y: n.y };
    }, nodeId);
  const header = page.locator(`[data-node-id="${nodeId}"] > div`).first();
  const box = await header.boundingBox();
  if (!box) throw new Error('term-A header has no bounding box');
  const before = await xy();
  await page.mouse.move(box.x + box.width - 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 40 + 140, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  expect(await xy()).toEqual(before);
});

test('lock snaps to DEFAULT_CAMERA and unlock restores the exact pre-lock camera (criterion 14)', async () => {
  const page = pages.get('A')!;
  const canvasId = await page.evaluate(() => Object.values((window as unknown as LockWindow).__canvasState!().assignments)[0]);

  // A distinctive pre-lock camera (all three params off-identity).
  const preLock = { panX: 333, panY: -77, zoom: 2.25 };
  await page.evaluate(
    ([id, cam]) => {
      (window as unknown as LockWindow).mosaic.canvas.dispatch({ type: 'setCamera', canvasId: id as string, camera: cam as Camera });
    },
    [canvasId, preLock] as const,
  );
  await expect.poll(() => cameraOf(page)).toEqual(preLock);

  await lockButton(page).click();
  await expect.poll(() => cameraOf(page)).toEqual({ panX: 0, panY: 0, zoom: 1 }); // DEFAULT_CAMERA

  await lockButton(page).click();
  await expect.poll(() => cameraOf(page)).toEqual(preLock); // exact restore
});

test('unlocking restores pan/zoom — a wheel changes zoom again (criterion 13)', async () => {
  const page = pages.get('A')!;

  await lockButton(page).click();
  await expect(lockButton(page)).toHaveAttribute('aria-pressed', 'true');
  await lockButton(page).click();
  await expect(lockButton(page)).toHaveAttribute('aria-pressed', 'false');

  const before = await cameraOf(page);
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, -240);
  await expect.poll(() => cameraOf(page).then((c) => c.zoom)).toBeGreaterThan(before.zoom);
});

test('lock is global — toggling in window A suppresses pan in window B (criterion 12)', async () => {
  const a = pages.get('A')!;
  const b = pages.get('B')!;

  // Lock from A; B's toggle must reflect it (global broadcast).
  await lockButton(a).click();
  await expect(lockButton(b)).toHaveAttribute('aria-pressed', 'true');

  // A drag on B's empty canvas must NOT pan the shared camera.
  const before = await cameraOf(b);
  await b.mouse.move(500, 500);
  await b.mouse.down();
  await b.mouse.move(300, 500, { steps: 5 });
  await b.mouse.up();
  await b.waitForTimeout(120);
  expect(await cameraOf(b)).toEqual(before);

  // Unlock from B; A's toggle must reflect it.
  await lockButton(b).click();
  await expect(lockButton(a)).toHaveAttribute('aria-pressed', 'false');
});

test('terminals stay typeable while locked (criterion 10)', async () => {
  const page = pages.get('A')!;
  const nodeId = 'term-A';
  await page.waitForFunction(
    (id) => typeof (window as unknown as LockWindow).__terminals?.[id] === 'function',
    nodeId,
  );
  const readOwn = (): Promise<string> =>
    page.evaluate((id) => (window as unknown as LockWindow).__terminals?.[id]?.() ?? '', nodeId);
  await expect.poll(async () => (await readOwn()).length, { timeout: 25_000 }).toBeGreaterThan(0);

  await lockButton(page).click();
  await expect(lockButton(page)).toHaveAttribute('aria-pressed', 'true');

  await page.locator(`[data-node-id="${nodeId}"] .xterm`).click();
  await page.keyboard.type('echo MOSAIC_LOCK""_OK');
  await page.keyboard.press('Enter');

  await expect.poll(readOwn, { timeout: 25_000 }).toContain('MOSAIC_LOCK_OK');

  // Verify the diag camera shows it is at the locked default for this test's record.
  expect((await diagOf(page)).camera).toEqual({ panX: 0, panY: 0, zoom: 1 });
});
