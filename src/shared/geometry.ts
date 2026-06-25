/**
 * Pure world↔screen geometry for the multi-monitor canvas — the crux of Mosaic.
 *
 * NO Electron / runtime imports: this module is plain TypeScript so it can be
 * exhaustively unit-tested in Node/vitest. It owns the canonical {@link Bounds}
 * and {@link Camera} types and every px↔DIP / anchor / bezel / grouping rule.
 *
 * Coordinate spaces:
 *  - **Virtual-desktop** (DIP): the OS arrangement; each monitor's `bounds` live
 *    here. May be negative (a monitor left of/above the primary has negative x/y).
 *  - **World**: a canvas's infinite plane. A node sits at a world point.
 *  - **Screen**: device pixels inside one monitor's window (origin at its top-left).
 *
 * v1 assumes every monitor is unrotated (rotation = 0); rotated/portrait
 * monitors carry swapped bounds but no rotation transform is applied yet.
 */

/** A rectangle in virtual-desktop (DIP) space: top-left origin, size in DIP. */
export type Bounds = { x: number; y: number; width: number; height: number };

/** Shared per-canvas camera: world-space pan and a uniform zoom factor. */
export type Camera = { panX: number; panY: number; zoom: number };

/** A 2D point. Used for world points, screen points, and physical offsets. */
export type Point = { x: number; y: number };

// ───────────────────────────── anchor + bezel ──────────────────────────────

/**
 * Pick a group's anchor: the leftmost monitor, tie-broken by topmost. Every
 * other monitor's world offset is measured relative to this one. Throws on an
 * empty group — a canvas with no monitors has no anchor (fail fast).
 */
export const pickAnchor = (monitors: Bounds[]): Bounds => {
  if (monitors.length === 0) throw new Error('pickAnchor: empty monitor group');
  return monitors.reduce((best, m) =>
    m.x < best.x || (m.x === best.x && m.y < best.y) ? m : best,
  );
};

/**
 * Accumulated bezel inset to add to a monitor's x within its group: one bezel
 * per vertical seam strictly to the LEFT of this monitor (between the anchor's
 * left edge and this monitor's left edge). `bezelPx === 0` ⇒ a gapless layout.
 *
 * "Seam" = a vertical boundary just left of a monitor that starts further right
 * than the anchor. We count DISTINCT seam columns between the anchor and this
 * monitor — monitors stacked in the same x-column share one seam, so a 2×2 wall
 * or a stacked side column never double-counts a bezel.
 *
 * A candidate column only counts if it shares this monitor's ROW (vertical
 * overlap), mirroring physicalSpan's perpendicular tie-break — so a monitor in a
 * different row between the anchor and the target doesn't add a bezel for a seam
 * the target doesn't actually sit behind. On rectangular layouts (every column
 * spans every row) this is identical; it only differs on irregular ones.
 */
const bezelGapBefore = (
  monitor: Bounds,
  anchor: Bounds,
  monitors: readonly Bounds[],
  bezelPx: number,
): number => {
  if (bezelPx === 0 || monitor.x <= anchor.x) return 0;
  const seamColumns = new Set(
    monitors
      .filter(
        (m) =>
          m.x > anchor.x &&
          m.x <= monitor.x &&
          m.y < monitor.y + monitor.height &&
          monitor.y < m.y + m.height,
      )
      .map((m) => m.x),
  );
  return seamColumns.size * bezelPx;
};

/** A monitor as the offset math needs it: its DIP rect plus its DPI scale. */
export type ScaledBounds = Bounds & { scaleFactor: number };

/** A monitor projected onto one axis: its `[lo, hi)` span + DPI scale, plus its
 *  range on the OTHER axis (`[plo, phi)`) for tie-breaking overlaps. */
type AxisSpan = { lo: number; hi: number; sf: number; plo: number; phi: number };

/**
 * PHYSICAL (reference-pixel) distance from `from` to `to` along one axis: each
 * DIP segment counts for `dipWidth × scaleFactor` of the monitor covering it
 * (`1.0` where none does). `spans` are the monitors projected onto that axis.
 *
 * This is the crux of mixed-DPI support: a 125% monitor that is 1536 DIP wide is
 * 1920 PHYSICAL px wide, so it must contribute 1920 — not 1536 — to a monitor's
 * offset, or content past it slides by the accumulated DPI error. With every
 * scale 1.0 this reduces to the plain DIP distance `to − from`.
 *
 * When several monitors overlap a segment in projection (a 2D / stacked layout),
 * `prefer` — the target monitor's range on the perpendicular axis — picks the one
 * actually in the target's row/column, so a different-DPI monitor stacked above a
 * row doesn't capture the row's horizontal scale (and vice-versa).
 */
const physicalSpan = (
  from: number,
  to: number,
  spans: readonly AxisSpan[],
  prefer: { lo: number; hi: number },
): number => {
  if (to === from) return 0;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const cuts = new Set<number>([lo, hi]);
  for (const s of spans) {
    if (s.lo > lo && s.lo < hi) cuts.add(s.lo);
    if (s.hi > lo && s.hi < hi) cuts.add(s.hi);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  let phys = 0;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const mid = (a + b) / 2;
    const covers = spans.filter((s) => s.lo <= mid && mid < s.hi);
    // Prefer a cover lined up with the target on the other axis; else any cover.
    const cover = covers.find((s) => s.plo < prefer.hi && prefer.lo < s.phi) ?? covers[0];
    phys += (b - a) * (cover ? cover.sf : 1);
  }
  return to > from ? phys : -phys;
};

/**
 * World offset (PHYSICAL px) for a monitor within its canvas group: the physical
 * distance from the anchor to this monitor along each axis (so mixed-DPI monitors
 * contribute their true physical size — see {@link physicalSpan}), plus a
 * mosaic-bezel inset for each vertical seam crossed to its left (NVIDIA-Surround
 * style). Handles 2D / stacked layouts, not just a single row. With a single
 * monitor (it IS the anchor) the offset is `{ x: 0, y: 0 }`.
 *
 * @param group  every monitor sharing the canvas — needed to integrate scale and
 *               count left seams. Defaults to `[monitor]`.
 */
export const monitorWorldOffset = (
  monitor: ScaledBounds,
  anchor: Bounds,
  bezelPx: number,
  group: readonly ScaledBounds[] = [monitor],
): Point => {
  const xSpans: AxisSpan[] = group.map((m) => ({ lo: m.x, hi: m.x + m.width, sf: m.scaleFactor, plo: m.y, phi: m.y + m.height }));
  const ySpans: AxisSpan[] = group.map((m) => ({ lo: m.y, hi: m.y + m.height, sf: m.scaleFactor, plo: m.x, phi: m.x + m.width }));
  return {
    x:
      physicalSpan(anchor.x, monitor.x, xSpans, { lo: monitor.y, hi: monitor.y + monitor.height }) +
      bezelGapBefore(monitor, anchor, group, bezelPx),
    y: physicalSpan(anchor.y, monitor.y, ySpans, { lo: monitor.x, hi: monitor.x + monitor.width }),
  };
};

// ───────────────────────────── render transform ────────────────────────────

/** A window's world-container CSS transform: translate (px) then uniform scale. */
export type ContainerTransform = { translateX: number; translateY: number; scale: number };

/**
 * CSS transform for a window's world container, whose children are positioned at
 * world coordinates (left/top = world x/y). World is in PHYSICAL pixels (1 unit =
 * 1 px on a 100% monitor); a child at world point W lands at this window's screen
 * (CSS px) `((W − pan) · zoom − physicalOffset) / scaleFactor`.
 *
 * `physicalOffset` is the monitor's PHYSICAL position within the canvas group
 * (its {@link monitorWorldOffset}, bezel included), subtracted in physical space
 * — NOT scaled by zoom — because a monitor sits at a fixed pixel offset on the
 * desk no matter how the canvas is zoomed.
 *
 * The `÷ scaleFactor` converts physical px → this monitor's CSS px (DIP). It's
 * what makes a continuous plane render at a UNIFORM physical size across monitors
 * of different DPI: on a 125% monitor the same world span is drawn into fewer CSS
 * px, so it ends up the same physical size as on a 100% monitor and the seams
 * line up. With `scaleFactor = 1` this is the plain world→screen transform.
 */
export const worldContainerTransform = (
  camera: Camera,
  physicalOffset: Point = { x: 0, y: 0 },
  scaleFactor = 1,
): ContainerTransform => ({
  scale: camera.zoom / scaleFactor,
  translateX: (-camera.panX * camera.zoom - physicalOffset.x) / scaleFactor,
  translateY: (-camera.panY * camera.zoom - physicalOffset.y) / scaleFactor,
});

/** Inverse of {@link worldContainerTransform}: a window screen point (CSS px) → world. */
export const screenToWorldPoint = (
  screen: Point,
  camera: Camera,
  physicalOffset: Point = { x: 0, y: 0 },
  scaleFactor = 1,
): Point => ({
  x: (screen.x * scaleFactor + physicalOffset.x) / camera.zoom + camera.panX,
  y: (screen.y * scaleFactor + physicalOffset.y) / camera.zoom + camera.panY,
});

// ───────────────────────────── focal zoom (F2) ─────────────────────────────

/** A node rectangle in world (physical-px) space — what {@link fitNodeCamera} frames. */
export type NodeRect = { x: number; y: number; width: number; height: number };

/** Inputs that shape the fit: the top bar inset + margin, the zoom clamp, and
 *  this window's physical offset + DPI scale (so the math matches the render). */
export type FitNodeOpts = {
  /** CSS-px height the AppBar overlay steals off the TOP of the window (BAR_H). */
  topInset: number;
  /** Fractional slack around the node (0.1 ⇒ fit to 90% of the available box). */
  margin: number;
  /** Zoom clamp — MIN_ZOOM. */
  minZoom: number;
  /** Zoom clamp — MAX_ZOOM. */
  maxZoom: number;
  /** This monitor's physical offset within its canvas group (physical px). */
  physicalOffset: Point;
  /** This monitor's DPI scale (world is physical px, the viewport is CSS px). */
  scaleFactor: number;
};

/**
 * The {@link Camera} that frames `node` to fill the AVAILABLE viewport (the
 * window minus the {@link FitNodeOpts.topInset} bar along the top) with the given
 * margin, centered. Pure and Electron-free, so it is unit-tested like the rest of
 * this module (F2).
 *
 * World is PHYSICAL px (see {@link worldContainerTransform}), so the CSS-px
 * `viewport` is multiplied by `scaleFactor` to get the available box in physical
 * px — exactly as `onWheel` scales a CSS-px cursor coord. The zoom is the binding
 * (smaller) axis fit, clamped to `[minZoom, maxZoom]`. The pan is solved so the
 * node's world-space center lands at the center of the AVAILABLE box: it is the
 * inverse of {@link screenToWorldPoint} at that center pixel, accounting for the
 * `topInset` (the available box starts `topInset` CSS px down the window) and this
 * monitor's `physicalOffset`.
 */
export const fitNodeCamera = (node: NodeRect, viewport: { width: number; height: number }, opts: FitNodeOpts): Camera => {
  const { topInset, margin, minZoom, maxZoom, physicalOffset, scaleFactor } = opts;
  // Available viewport in PHYSICAL px (world units): full width, height minus bar.
  const availW = viewport.width * scaleFactor;
  const availH = (viewport.height - topInset) * scaleFactor;
  const m = 1 + margin;
  const zoom = Math.min(maxZoom, Math.max(minZoom, Math.min(availW / (node.width * m), availH / (node.height * m))));
  // The available box's center in this window's CSS px: horizontally the window
  // center; vertically the center of the region BELOW the bar.
  const centerCssX = viewport.width / 2;
  const centerCssY = topInset + (viewport.height - topInset) / 2;
  // Invert screenToWorldPoint at that center pixel so it resolves to the node
  // center: world = (cssCenter·sf + offset) / zoom + pan ⇒ pan = nodeCenter − that.
  const panX = node.x + node.width / 2 - (centerCssX * scaleFactor + physicalOffset.x) / zoom;
  const panY = node.y + node.height / 2 - (centerCssY * scaleFactor + physicalOffset.y) / zoom;
  return { panX, panY, zoom };
};

// ─────────────────────────── menu anchor clamp (F7) ────────────────────────

/** Pin `n` into `[lo, hi]`. Used by the menu-anchor clamp. */
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** The viewport / menu sizes the clamp needs, in CSS px. */
export type Size = { width: number; height: number };

/** Clamp knobs (F7): the edge gutter and the top inset that clears the AppBar. */
export type ClampMenuOpts = {
  /** Gutter (CSS px) the menu keeps from every viewport edge. */
  gutter: number;
  /** Extra inset off the TOP so the menu never opens under the AppBar (BAR_H). */
  topInset: number;
};

/**
 * Clamp a cursor anchor so a `menu`-sized panel stays fully inside the `viewport`
 * (F7-D2 / F7-3). Pure, Electron-free, and DPI-agnostic: the anchor is plain
 * viewport CSS px because the menu is screen-space chrome — it is NEVER scaled by
 * zoom or shifted by a monitor's physicalOffset (that is reserved for the SPAWN
 * point, which goes through {@link screenToWorldPoint}; never conflate them).
 *
 * x is pinned to `[gutter, viewportW − menuW − gutter]`; y to
 * `[topInset + gutter, viewportH − menuH − gutter]` so the panel clears the
 * AppBar overlay along the top and never spills off the right/bottom. The
 * `Math.max(...)` on each upper bound guards a viewport narrower/shorter than the
 * menu — it pins to the gutter (the top floor for y) rather than going negative.
 */
export const clampMenuAnchor = (cursor: Point, viewport: Size, menu: Size, opts: ClampMenuOpts): Point => {
  const { gutter, topInset } = opts;
  const top = topInset + gutter;
  return {
    x: clamp(cursor.x, gutter, Math.max(gutter, viewport.width - menu.width - gutter)),
    y: clamp(cursor.y, top, Math.max(top, viewport.height - menu.height - gutter)),
  };
};

// ─────────────────────────── fit-to-box projection ─────────────────────────

/** A monitor's position within a preview box (CSS px), for the launch-screen map. */
export type MappedRect = { id: string; left: number; top: number; width: number; height: number };

/** A rectangle in WORLD (physical-px) space, the unit {@link fitWorldRects} fits. */
export type WorldRect = { id: string; x: number; y: number; width: number; height: number };

/**
 * Fit a set of WORLD-space rects (PHYSICAL px) into a preview `box`, preserving
 * aspect + relative layout — the minimap's projection (F5) and the shared
 * fit-to-box primitive behind {@link layoutMonitors}. Returns ONE `scale` + a
 * reusable `project` closure so EVERY rect lands in the same frame (the
 * load-bearing F5-AC1 requirement — no per-rect scale divergence): the world bbox
 * over all inputs, a single uniform `scale = min((box−2pad)/spanW, …/spanH)`, and
 * a centering offset.
 *
 * Guards: empty input → a degenerate `scale: 0` frame whose `project` returns a
 * zero-size rect at the box's top-left corner (`pad`), and the `|| 1` zero-span
 * guard so a single point can't divide by zero.
 *
 * `unproject` is the inverse of `project` for a POINT (box CSS px → world px) —
 * the minimap's click-to-recenter (F5) maps a click on the map back to the world
 * point under it. Empty input → a frame whose `unproject` returns the origin.
 *
 * Pure / Electron-free, so it unit-tests like the rest of this module.
 */
export const fitWorldRects = (
  rects: WorldRect[],
  box: { width: number; height: number },
  pad = 6,
): { scale: number; project: (r: WorldRect) => MappedRect; unproject: (p: Point) => Point } => {
  if (rects.length === 0) {
    return {
      scale: 0,
      project: (r) => ({ id: r.id, left: pad, top: pad, width: 0, height: 0 }),
      unproject: () => ({ x: 0, y: 0 }),
    };
  }
  const minX = Math.min(...rects.map((r) => r.x));
  const minY = Math.min(...rects.map((r) => r.y));
  const maxX = Math.max(...rects.map((r) => r.x + r.width));
  const maxY = Math.max(...rects.map((r) => r.y + r.height));
  const spanW = maxX - minX || 1;
  const spanH = maxY - minY || 1;
  const scale = Math.min((box.width - 2 * pad) / spanW, (box.height - 2 * pad) / spanH);
  const offsetX = (box.width - spanW * scale) / 2;
  const offsetY = (box.height - spanH * scale) / 2;
  return {
    scale,
    project: (r) => ({
      id: r.id,
      left: offsetX + (r.x - minX) * scale,
      top: offsetY + (r.y - minY) * scale,
      width: r.width * scale,
      height: r.height * scale,
    }),
    // Inverse of project for a point. A degenerate (scale 0) frame maps every
    // click to the bbox top-left rather than dividing by zero.
    unproject: (p) =>
      scale === 0 ? { x: minX, y: minY } : { x: minX + (p.x - offsetX) / scale, y: minY + (p.y - offsetY) / scale },
  };
};

/**
 * Scale + centre a set of monitor bounds to fit inside a preview `box`,
 * preserving their real relative layout and aspect — the launch screen's
 * "floor plan of your desk". `pad` insets the box on every side. A thin DIP-frame
 * wrapper over {@link fitWorldRects}: it maps each monitor's `bounds` to a world
 * rect and projects with the one shared scale.
 */
export const layoutMonitors = (
  monitors: { id: string; bounds: Bounds }[],
  box: { width: number; height: number },
  pad = 16,
): MappedRect[] => {
  const rects = monitors.map((m) => ({ id: m.id, ...m.bounds }));
  const { project } = fitWorldRects(rects, box, pad);
  return rects.map(project);
};

// ───────────────────────────── canvas grouping ─────────────────────────────

/** A display tagged with the canvas it's assigned to, plus its OS geometry. */
export type DisplayInput = {
  /** Stable display id (Electron `Display.id` as a string, or any unique key). */
  id: string;
  /** Canvas this monitor is currently assigned to. */
  canvasId: string;
  /** OS virtual-desktop bounds (DIP). */
  bounds: Bounds;
  /** DPI scale factor for this display (1.0 / 1.5 / 2.0…). */
  scaleFactor: number;
};

/** One monitor inside a resolved canvas group, with its computed world offset. */
export type GroupedMonitor = {
  id: string;
  bounds: Bounds;
  scaleFactor: number;
  /** {@link monitorWorldOffset} for this monitor within its group (physical px). */
  worldOffset: Point;
};

/** A canvas and all the monitors mapped to it, sharing one continuous plane. */
export type CanvasGroup = {
  canvasId: string;
  /**
   * The shared GLOBAL-frame anchor — the leftmost monitor across ALL present
   * displays (tie-break topmost), identical for every group. Offsets are
   * measured against it (not a per-group anchor) so a monitor's view stays put
   * when monitors join or leave its canvas.
   */
  anchor: Bounds;
  /** Every monitor on this canvas, each with its world offset. */
  monitors: GroupedMonitor[];
};

/**
 * Group displays by canvas id and give every monitor its {@link monitorWorldOffset}.
 * This is the live mapping the window/render layers consume.
 *
 * Offsets are computed in ONE global frame anchored over **all** present
 * displays — not per canvas group — so a monitor's offset depends only on its
 * own physical position, never on which canvas it currently shares. That's what
 * keeps a canvas's layout stable across reassignment (success-criterion #1):
 * pulling a monitor off a canvas leaves the monitors that stay exactly where
 * they were, and dropping it back restores the identical layout. A per-group
 * anchor instead flips when the group's leftmost monitor leaves, sliding every
 * remaining view to a new region of the plane.
 *
 * Insertion order of distinct canvas ids is preserved; monitors keep their input
 * order within a group. Pure — same input always yields the same output.
 */
export const groupByCanvas = (displays: DisplayInput[], bezelPx: number): CanvasGroup[] => {
  if (displays.length === 0) return [];

  const order: string[] = [];
  const byCanvas = new Map<string, DisplayInput[]>();
  for (const d of displays) {
    const existing = byCanvas.get(d.canvasId);
    if (existing) existing.push(d);
    else {
      byCanvas.set(d.canvasId, [d]);
      order.push(d.canvasId);
    }
  }

  // One frame shared by every canvas: anchor + scale integration + seam-counting
  // span ALL monitors, so canvas assignment can't move any monitor's view.
  const allScaled: ScaledBounds[] = displays.map((d) => ({ ...d.bounds, scaleFactor: d.scaleFactor }));
  const anchor = pickAnchor(allScaled);

  return order.map((canvasId) => {
    const members = byCanvas.get(canvasId) ?? [];
    const monitors: GroupedMonitor[] = members.map((m) => ({
      id: m.id,
      bounds: m.bounds,
      scaleFactor: m.scaleFactor,
      worldOffset: monitorWorldOffset({ ...m.bounds, scaleFactor: m.scaleFactor }, anchor, bezelPx, allScaled),
    }));
    return { canvasId, anchor, monitors };
  });
};
