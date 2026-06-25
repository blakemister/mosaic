import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type * as monaco from 'monaco-editor';
import type { CanvasState } from '../../src/shared/canvas';
import type { Camera } from '../../src/shared/geometry';
import type { MosaicApi } from '../../src/shared/types';

/**
 * In-app proof of the editor node (T5.10 / criterion #10): a Monaco editor node
 * renders, edits text in memory, reflows to its body box, and — crucially —
 * lands the caret on the CORRECT character when the canvas is CSS-`scale()`d to
 * zoom 0.5 and 2. SAVE-to-disk is out of scope (no write IPC), so these never
 * assert a disk write — only the in-memory model.
 */
type EditorWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __editors?: Record<string, monaco.editor.IStandaloneCodeEditor>;
};

const HEADER_H = 26; // CanvasView node header height (inside the scaled container)

let app: ElectronApplication;
let page: Page;
let canvasId: string;

const setCamera = async (c: Camera): Promise<void> => {
  await page.evaluate(
    ({ id, cam }) => (window as unknown as EditorWindow).mosaic.canvas.dispatch({ type: 'setCamera', canvasId: id, camera: cam }),
    { id: canvasId, cam: c },
  );
  await expect
    .poll(() => page.evaluate((id) => (window as unknown as EditorWindow).__canvasState!().cameras[id]?.zoom, canvasId))
    .toBe(c.zoom);
};

// The editor node's world top-left, and where on screen we want it pinned —
// clear of the AppBar (36px) and the viewport edges so Playwright clicks land.
const NODE_WORLD = { x: 4000, y: 4000 };
const PIN_SCREEN = { x: 120, y: 150 };

/** Set zoom while keeping the node pinned at PIN_SCREEN. With offset 0 /
 *  scaleFactor 1, screen = (world − pan)·zoom, so pan = world − pin/zoom puts the
 *  node's top-left at PIN_SCREEN at ANY zoom (the node stays clickable). */
const pinNodeAtZoom = (zoom: number): Promise<void> =>
  setCamera({ panX: NODE_WORLD.x - PIN_SCREEN.x / zoom, panY: NODE_WORLD.y - PIN_SCREEN.y / zoom, zoom });

/** The Monaco editor root for a given node id. */
const editorOf = (id: string) => page.locator(`[data-node-id="${id}"] .monaco-editor`).first();
/** The Monaco scrollable content (where text lines + caret live), for hit-testing. */
const linesOf = (id: string) => page.locator(`[data-node-id="${id}"] .view-lines`).first();

test.beforeAll(async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-editor-e2e-'));
  app = await _electron.launch({ args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`] });
  page = await app.firstWindow();
  await page.getByRole('button', { name: /Enter the workspace/ }).click();
  await page.waitForFunction(() => typeof (window as unknown as EditorWindow).__canvasState === 'function');
  canvasId = (await page.evaluate(
    () => Object.values((window as unknown as EditorWindow).__canvasState!().assignments)[0],
  )) as string;
  // Place the editor node FAR from the seeded `term-*` node (world ~40,40) so the
  // terminal's xterm canvas can't intercept clicks meant for the editor, then pan
  // the camera so the editor sits at the viewport origin at zoom 1.
  await page.evaluate(
    (c) =>
      (window as unknown as EditorWindow).mosaic.canvas.dispatch({
        type: 'addNode',
        node: { kind: 'editor', id: 'ed-1', canvasId: c, x: 4000, y: 4000, width: 800, height: 480 },
      }),
    canvasId,
  );
  await pinNodeAtZoom(1);
  await expect(editorOf('ed-1')).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
});

test('a scratch editor node renders Monaco and edits text in memory', async () => {
  await linesOf('ed-1').click();
  await page.keyboard.type('hello mosaic');
  // The typed text is in the live model (read via Monaco's DOM, no disk involved).
  await expect(linesOf('ed-1')).toContainText('hello mosaic');
});

test('clicks land on the correct character at zoom 0.5 and 2 (hit-testing under the canvas scale)', async () => {
  // For each zoom: seed a known line, ask MONACO where column 5 renders in its OWN
  // unscaled editor-local space (`getScrolledVisiblePosition` → the D|E glyph
  // boundary, which our offsetWidth-driven layout() keeps in true CSS px), map it
  // through the canvas scale (`× zoom`, scaleFactor 1) + the editor's scaled
  // screen origin, click just inside that boundary, and type a marker. If the
  // editor's hit-testing agrees with its rendering under the ancestor
  // transform:scale(zoom), the caret lands at column 5 and the marker splits
  // ABCD|EFGH. A desynced hit-test (the bug this guards) lands the caret on a
  // different column and fails. A nudge of 1/10 of a cell into the glyph keeps
  // sub-pixel rounding from snapping back to column 4.
  await linesOf('ed-1').click();

  for (const zoom of [0.5, 2] as const) {
    // Keep the editor pinned at PIN_SCREEN across zooms so its first line stays
    // clickable (clear of the AppBar + viewport edges) at both 0.5 and 2.
    await pinNodeAtZoom(zoom);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('ABCDEFGH');

    const probe = await page.evaluate(
      ({ id, z }) => {
        const ed = (window as unknown as EditorWindow).__editors![id];
        const host = ed.getContainerDomNode();
        const r = host.getBoundingClientRect(); // scaled page rect of the editor host
        const p5 = ed.getScrolledVisiblePosition({ lineNumber: 1, column: 5 })!; // D|E boundary
        const p6 = ed.getScrolledVisiblePosition({ lineNumber: 1, column: 6 })!;
        const cell = p6.left - p5.left; // one glyph's local width (unscaled CSS px)
        const localX = p5.left + cell * 0.1; // just inside column 5 → caret at col 5
        const localY = p5.top + p5.height / 2;
        return { x: r.left + localX * z, y: r.top + localY * z };
      },
      { id: 'ed-1', z: zoom },
    );

    await page.mouse.click(probe.x, probe.y);
    await page.keyboard.type('|');
    await expect(linesOf('ed-1')).toContainText('ABCD|EFGH');
  }
  await pinNodeAtZoom(1);
});

test('the editor reflows to its node body box (layout() fills the container)', async () => {
  // Monaco's scrollable element should match the node body width (800) minus the
  // header inset (the body box is the node minus HEADER_H tall). We assert the
  // editor filled its container rather than rendering at a default 0/clamped size.
  const dims = await editorOf('ed-1').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  expect(dims.w).toBeGreaterThan(700); // ~800 at zoom 1, modulo borders
  expect(dims.h).toBeGreaterThan(480 - HEADER_H - 40); // fills the body, not collapsed
});
