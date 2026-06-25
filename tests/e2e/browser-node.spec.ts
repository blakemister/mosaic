import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasNode, CanvasState } from '../../src/shared/canvas';
import { overlayBounds } from '../../src/shared/node-overlay';
import type { Camera, Point } from '../../src/shared/geometry';
import type { DipRect } from '../../src/shared/ipc-guards';
import type { BrowserState, MosaicApi } from '../../src/shared/types';

/**
 * Proves the browser node's NATIVE overlay (a WebContentsView positioned by main)
 * lands where the ONE canonical transform predicts on the 125% monitor — by reading
 * the MAIN-applied rect via `__diag().overlayBounds[id]` (NOT the placeholder's
 * boundingBox, which can't see the OS-composited overlay). This is the browser
 * slice of the mixed-DPI invariant (success criterion #11).
 */

/** Mirrors CanvasView's HEADER_H + BROWSER_NAV_H — a browser node's native overlay
 *  is inset below BOTH the header and the in-body nav row (both scale with the
 *  container). The total inset is what overlayBounds' `headerPx` param receives. */
const HEADER_H = 26;
const BROWSER_NAV_H = 30;
const BROWSER_OVERLAY_INSET = HEADER_H + BROWSER_NAV_H;

const DISPLAYS = [
  { id: 'L', bounds: { x: -1920, y: -283, width: 1920, height: 1080 }, scaleFactor: 1 },
  { id: 'M', bounds: { x: 0, y: 0, width: 1536, height: 960 }, scaleFactor: 1.25 },
  { id: 'R', bounds: { x: 1536, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
];

type Diag = {
  scaleFactor: number;
  physicalOffset: Point;
  camera: Camera;
  innerWidth: number;
  innerHeight: number;
  overlayBounds: Record<string, DipRect>;
};
type DiagWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __diag?: () => Diag;
};

let app: ElectronApplication;
const pages = new Map<string, Page>();
let canvasId: string;

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-browser-e2e-'));
  app = await _electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
    env: { ...process.env, MOSAIC_FAKE_DISPLAYS: JSON.stringify(DISPLAYS) },
  });
  await expect.poll(() => app.windows().length).toBe(3);
  for (const page of app.windows()) {
    const id = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
    if (id) pages.set(id, page);
  }
  const M = pages.get('M')!;
  await M.getByRole('button', { name: /Enter the workspace/ }).click();
  for (const page of pages.values()) {
    await page.waitForFunction(() => typeof (window as unknown as DiagWindow).__diag === 'function');
  }
  canvasId = (await M.evaluate(
    () => Object.values((window as unknown as DiagWindow).__canvasState!().assignments)[0],
  )) as string;
});

test.afterAll(async () => {
  await app?.close();
});

test('main creates the WebContentsView on addNode and broadcasts its initial state', async () => {
  const M = pages.get('M')!;
  // Subscribe BEFORE adding the node, then add it — the manager emits an initial
  // BrowserState on create, which only fires if main-driven create ran.
  const gotState = M.evaluate(
    (id) =>
      new Promise<BrowserState>((res) => {
        const off = (window as unknown as DiagWindow).mosaic.browser.onState((s) => {
          if (s.id === id) {
            off();
            res(s);
          }
        });
      }),
    'browser-1',
  );
  await M.evaluate(
    ({ id, c }) => {
      const w = window as unknown as DiagWindow;
      w.mosaic.canvas.dispatch({ type: 'setCamera', canvasId: c, camera: { panX: 0, panY: 0, zoom: 1.5 } });
      // Fully inside M's viewport at zoom 1.5 (so ONLY M pushes — no seam-straddle thrash).
      w.mosaic.canvas.dispatch({
        type: 'addNode',
        node: { kind: 'browser', id, canvasId: c, x: 1500, y: 400, width: 600, height: 400, url: 'https://example.com' },
      });
    },
    { id: 'browser-1', c: canvasId },
  );
  const state = await gotState;
  expect(state.id).toBe('browser-1');
});

test('the browser overlay lands at the canonical transform on the 125% monitor', async () => {
  const M = pages.get('M')!;
  // Wait for M's CanvasView to push the overlay rect for the node.
  await expect
    .poll(() => M.evaluate((id) => (window as unknown as DiagWindow).__diag!().overlayBounds[id], 'browser-1'))
    .toBeTruthy();

  const d = await M.evaluate(() => (window as unknown as DiagWindow).__diag!());
  const node = (await M.evaluate(
    (id) => (window as unknown as DiagWindow).__canvasState!().nodes[id],
    'browser-1',
  )) as CanvasNode;
  expect(node.kind).toBe('browser');
  expect(d.scaleFactor).toBe(1.25);

  const pushed = d.overlayBounds['browser-1'];
  const expected = overlayBounds(node, d.camera, d.physicalOffset, d.scaleFactor, BROWSER_OVERLAY_INSET);

  // The renderer is the SOLE evaluator: the rect main applied is EXACTLY the pure
  // overlayBounds for the same node + this window's camera/offset/scaleFactor.
  expect(pushed.x).toBeCloseTo(expected.x, 0);
  expect(pushed.y).toBeCloseTo(expected.y, 0);
  expect(pushed.width).toBeCloseTo(expected.width, 0);
  expect(pushed.height).toBeCloseTo(expected.height, 0);

  // Regression guard: the width is the DPI-correct world·(zoom/scaleFactor); a
  // dropped /scaleFactor (world·zoom) would be > 4px off (600·1.5/1.25=720 vs 900).
  const correctWidth = (node.width * d.camera.zoom) / d.scaleFactor;
  const droppedWidth = node.width * d.camera.zoom;
  expect(Math.abs(pushed.width - correctWidth)).toBeLessThan(2);
  expect(Math.abs(pushed.width - droppedWidth)).toBeGreaterThan(4);

  await M.screenshot({ path: 'test-results/browser-node-M.png' });
});

test('the browser node survives a monitor reassignment (view not destroyed on unmount)', async () => {
  const M = pages.get('M')!;
  // Reassign M away from the node's canvas (its placeholder unmounts on M) then back.
  // A placeholder unmount must NOT destroy the view — only removeNode does — so the
  // node persists and M re-pushes its overlay when it returns.
  await M.evaluate(() => {
    const w = window as unknown as DiagWindow;
    const displayId = new URLSearchParams(location.search).get('displayId')!;
    w.mosaic.canvas.dispatch({ type: 'assignMonitor', displayId, canvasId: 'reassign-tmp' });
  });
  await expect
    .poll(() => M.evaluate(() => (window as unknown as DiagWindow).__canvasState!().nodes['browser-1'] !== undefined))
    .toBe(true); // the node is still in the store (reassignment never removes nodes)

  await M.evaluate(
    (c) => {
      const w = window as unknown as DiagWindow;
      const displayId = new URLSearchParams(location.search).get('displayId')!;
      w.mosaic.canvas.dispatch({ type: 'assignMonitor', displayId, canvasId: c });
    },
    canvasId,
  );
  // Back on the canvas: M re-pushes the overlay for the still-living node.
  await expect
    .poll(() => M.evaluate(() => (window as unknown as DiagWindow).__diag!().overlayBounds['browser-1']))
    .toBeTruthy();
});
