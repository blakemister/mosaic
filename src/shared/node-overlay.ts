/**
 * Pure overlay geometry for the native-overlay (browser) node. This is the ONE
 * place a `WebContentsView`'s on-screen rect is computed: it APPLIES the canonical
 * {@link worldContainerTransform} to a node's world rect — it never re-derives
 * screen coordinates with a parallel formula (that parallel-convention trap is
 * lessons #1/#2). Electron-free and table-tested off the identity surface, so the
 * two-process overlay stays pinned to the DOM at every zoom/DPI/offset.
 */
import { worldContainerTransform } from './geometry';
import type { Camera, Point } from './geometry';
import type { DipRect } from './ipc-guards';

/** Just the world rect of a node — the fields {@link overlayBounds} reads. */
export type WorldBox = { x: number; y: number; width: number; height: number };

/**
 * A browser node's BODY rect (below the 26px header) in this window's CSS/DIP px —
 * exactly what `WebContentsView.setBounds` consumes (DIP == this window's CSS px).
 *
 * Two correctness traps, both invisible at `zoom === 1`:
 * 1. **Header scaling.** The header lives INSIDE the world container's `scale()`
 *    and carries no counter-scale, so on screen it occupies `headerPx · t.scale`
 *    DIP, NOT a fixed `headerPx`. A fixed-DIP header drifts by `headerPx·(1−scale)`.
 * 2. **Round edges, derive size.** Rounding the position and the size independently
 *    (`round(x)`, `round(w)`) lets `round(x)+round(w) ≠ round(x+w)`, opening a 1px
 *    gap between seam-adjacent overlays. Round the two EDGES, then subtract.
 */
export const overlayBounds = (
  node: WorldBox,
  camera: Camera,
  physicalOffset: Point,
  scaleFactor: number,
  headerPx: number,
): DipRect => {
  const t = worldContainerTransform(camera, physicalOffset, scaleFactor); // the SAME canonical transform
  const headerDip = headerPx * t.scale; // scales with the container — NOT fixed DIP
  const left = Math.round(node.x * t.scale + t.translateX);
  const right = Math.round((node.x + node.width) * t.scale + t.translateX);
  const top = Math.round(node.y * t.scale + t.translateY + headerDip);
  const bottom = Math.round((node.y + node.height) * t.scale + t.translateY);
  return { x: left, y: top, width: right - left, height: Math.max(0, bottom - top) };
};

/**
 * The view's own content-zoom factor (`webContents.setZoomFactor`), so the page
 * content scales physically WITH the canvas — not just the view box. The DOM nodes
 * render through the world container's `scale(camera.zoom / scaleFactor)`, so the
 * page must zoom by the SAME factor to be the same physical size as the terminals
 * beside it. On a 125% monitor, `camera.zoom` alone renders the page 25% oversized
 * (it ignores the `/ scaleFactor` the rest of the canvas applies).
 */
export const overlayContentZoom = (camera: Camera, scaleFactor: number): number =>
  camera.zoom / scaleFactor;
