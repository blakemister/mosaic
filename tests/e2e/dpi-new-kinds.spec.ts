import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasState } from '../../src/shared/canvas';
import type { Camera, Point } from '../../src/shared/geometry';
import type { MosaicApi } from '../../src/shared/types';

/**
 * The mixed-DPI invariant (success criterion #11) for the new DOM kinds. Files and
 * editor nodes ride the SAME canonical CSS transform as the terminal, so a node at
 * world point W must render so that `cssX · scaleFactor + physicalOffset.x == W` on
 * the 125% monitor — exactly the continuity dpi-alignment.spec proves for terminals,
 * now asserted for the owned DOM kinds too. (The browser node's native overlay is
 * covered separately in browser-node.spec via __diag().overlayBounds.)
 */
const DISPLAYS = [
  { id: 'L', bounds: { x: -1920, y: -283, width: 1920, height: 1080 }, scaleFactor: 1 },
  { id: 'M', bounds: { x: 0, y: 0, width: 1536, height: 960 }, scaleFactor: 1.25 },
  { id: 'R', bounds: { x: 1536, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
];

type Diag = { scaleFactor: number; physicalOffset: Point; camera: Camera };
type DiagWindow = Window & { mosaic: MosaicApi; __canvasState?: () => CanvasState; __diag?: () => Diag };

let app: ElectronApplication;
let M: Page;
let canvasId: string;

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-dpi-kinds-'));
  app = await _electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
    env: { ...process.env, MOSAIC_FAKE_DISPLAYS: JSON.stringify(DISPLAYS) },
  });
  await expect.poll(() => app.windows().length).toBe(3);
  for (const page of app.windows()) {
    const id = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
    if (id === 'M') M = page;
  }
  await M.getByRole('button', { name: /Enter the workspace/ }).click();
  await M.waitForFunction(() => typeof (window as unknown as DiagWindow).__diag === 'function');
  canvasId = (await M.evaluate(
    () => Object.values((window as unknown as DiagWindow).__canvasState!().assignments)[0],
  )) as string;
  // zoom ≠ 1 AND scaleFactor ≠ 1 AND offset ≠ 0 — the off-identity surface.
  await M.evaluate((c) => {
    (window as unknown as DiagWindow).mosaic.canvas.dispatch({ type: 'setCamera', canvasId: c, camera: { panX: 0, panY: 0, zoom: 1.5 } });
    const d = (window as unknown as DiagWindow).mosaic.canvas.dispatch;
    // Placed fully within M's viewport at zoom 1.5 (M's world span ≈ x[1280,2560]).
    d({ type: 'addNode', node: { kind: 'files', id: 'f', canvasId: c, x: 1500, y: 400, width: 600, height: 400, cwd: '' } });
    d({ type: 'addNode', node: { kind: 'editor', id: 'e', canvasId: c, x: 1700, y: 460, width: 600, height: 400 } });
  }, canvasId);
});

test.afterAll(async () => {
  await app?.close();
});

for (const { id, kind } of [
  { id: 'f', kind: 'files' },
  { id: 'e', kind: 'editor' },
]) {
  test(`a ${kind} node lands on the continuous desk line across the 125% seam (deskX == worldX)`, async () => {
    const box = await M.locator(`[data-node-id="${id}"]`).boundingBox();
    const d = await M.evaluate(() => (window as unknown as DiagWindow).__diag!());
    const node = await M.evaluate((nid) => (window as unknown as DiagWindow).__canvasState!().nodes[nid], id);
    if (!box || !node) throw new Error(`${kind} node ${id} did not render on M`);

    // deskX = cssX · scaleFactor + physicalOffset.x recovers (worldX − pan)·zoom — the
    // monitor-independent desk position. At pan 0 that's worldX·zoom; the point that it's
    // SAME on every monitor (independent of scaleFactor/offset) is the continuity invariant.
    const deskX = box.x * d.scaleFactor + d.physicalOffset.x;
    expect(Math.abs(deskX - node.x * d.camera.zoom)).toBeLessThan(2);
    // Uniform physical size: the rendered physical width is the world width (zoom 1.5
    // out, 1.25 down ⇒ on screen it's world·1.5/1.25 css, ·1.25 back to physical = world·1.5).
    // Uniform physical size: physWidth == world·zoom (a dropped /scaleFactor would be
    // ~25% off); the few-px tolerance absorbs sub-pixel boundingBox rounding.
    const physWidth = box.width * d.scaleFactor;
    expect(Math.abs(physWidth - node.width * d.camera.zoom)).toBeLessThan(5);
  });
}
