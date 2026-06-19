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
 */
const bezelGapBefore = (
  monitor: Bounds,
  anchor: Bounds,
  monitors: Bounds[],
  bezelPx: number,
): number => {
  if (bezelPx === 0 || monitor.x <= anchor.x) return 0;
  const seamColumns = new Set(
    monitors.filter((m) => m.x > anchor.x && m.x <= monitor.x).map((m) => m.x),
  );
  return seamColumns.size * bezelPx;
};

/**
 * World offset for a monitor within its canvas group: anchor-relative position
 * plus a mosaic-bezel inset for each seam crossed to its left (NVIDIA-Surround
 * style). `y` is purely anchor-relative; `x` adds `bezelGapBefore`. With a
 * single monitor (it IS the anchor) the offset is `{ x: 0, y: 0 }`.
 *
 * @param group  every monitor sharing the canvas — needed to count left seams.
 *               Defaults to `[monitor, anchor]` so a 1-seam call still works.
 */
export const monitorWorldOffset = (
  monitor: Bounds,
  anchor: Bounds,
  bezelPx: number,
  group: Bounds[] = [monitor, anchor],
): Point => ({
  x: monitor.x - anchor.x + bezelGapBefore(monitor, anchor, group, bezelPx),
  y: monitor.y - anchor.y,
});

// ───────────────────────────── world ↔ screen ──────────────────────────────

/**
 * Inputs that map a canvas world point into one monitor's device-pixel screen
 * space. `physicalOffset` is the monitor's {@link monitorWorldOffset} (in DIP);
 * `scaleFactor` is its DPI (1.0 / 1.5 / 2.0…).
 */
export type ScreenTransform = {
  camera: Camera;
  scaleFactor: number;
  physicalOffset: Point;
};

/**
 * World → screen for a monitor, per the SPEC formula
 * `camera × (1/scaleFactor) + physicalOffset`:
 *
 *   screen = ((world − pan) × zoom + physicalOffset) × (1 / scaleFactor)
 *
 * The camera (pan/zoom) is applied in world units, the physical offset stitches
 * monitors of a group into one plane, and the whole thing is divided by the DPI
 * scale to land in device pixels. Exact inverse of {@link screenToWorld}.
 */
export const worldToScreen = (world: Point, t: ScreenTransform): Point => {
  const { camera, scaleFactor, physicalOffset } = t;
  return {
    x: ((world.x - camera.panX) * camera.zoom + physicalOffset.x) / scaleFactor,
    y: ((world.y - camera.panY) * camera.zoom + physicalOffset.y) / scaleFactor,
  };
};

/**
 * Screen → world: the exact algebraic inverse of {@link worldToScreen}. For any
 * finite transform with `zoom !== 0` this is a true round-trip
 * (`screenToWorld(worldToScreen(p)) === p`).
 *
 *   world = (screen × scaleFactor − physicalOffset) / zoom + pan
 */
export const screenToWorld = (screen: Point, t: ScreenTransform): Point => {
  const { camera, scaleFactor, physicalOffset } = t;
  return {
    x: (screen.x * scaleFactor - physicalOffset.x) / camera.zoom + camera.panX,
    y: (screen.y * scaleFactor - physicalOffset.y) / camera.zoom + camera.panY,
  };
};

// ───────────────────────────── render transform ────────────────────────────

/** A window's world-container CSS transform: translate (px) then uniform scale. */
export type ContainerTransform = { translateX: number; translateY: number; scale: number };

/**
 * CSS transform for a window's world container, whose children are positioned at
 * world coordinates (left/top = world x/y). A child at world point W lands at
 * screen (CSS px) `(W − pan) · zoom − physicalOffset`.
 *
 * `physicalOffset` is the monitor's PHYSICAL position within the canvas group
 * (its {@link monitorWorldOffset}, bezel included) and is subtracted in SCREEN
 * space — NOT scaled by zoom — because a monitor sits at a fixed pixel offset on
 * the desk no matter how the canvas is zoomed. That keeps the monitors of one
 * canvas contiguous (one continuous surface) at every zoom level. Scaling the
 * offset by zoom instead makes the monitors overlap (show duplicates) when
 * zoomed out. Pass `{ x: 0, y: 0 }` for a lone-monitor view.
 *
 * No DPI division: CSS pixels are device-independent (DIP) — the same space as
 * Electron's display bounds — so the offset is already in the right units (cf.
 * {@link worldToScreen}, the DPI-explicit form from the SPEC).
 */
export const worldContainerTransform = (
  camera: Camera,
  physicalOffset: Point = { x: 0, y: 0 },
): ContainerTransform => ({
  scale: camera.zoom,
  translateX: -camera.panX * camera.zoom - physicalOffset.x,
  translateY: -camera.panY * camera.zoom - physicalOffset.y,
});

/** Inverse of {@link worldContainerTransform}: a window screen point (CSS px) → world. */
export const screenToWorldPoint = (
  screen: Point,
  camera: Camera,
  physicalOffset: Point = { x: 0, y: 0 },
): Point => ({
  x: (screen.x + physicalOffset.x) / camera.zoom + camera.panX,
  y: (screen.y + physicalOffset.y) / camera.zoom + camera.panY,
});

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
  /** {@link monitorWorldOffset} for this monitor within its group (DIP). */
  worldOffset: Point;
};

/** A canvas and all the monitors mapped to it, sharing one continuous plane. */
export type CanvasGroup = {
  canvasId: string;
  /** The group's anchor (leftmost, tie-break topmost). */
  anchor: Bounds;
  /** Every monitor on this canvas, each with its world offset. */
  monitors: GroupedMonitor[];
};

/**
 * Group displays by canvas id and, for each canvas, pick its anchor and compute
 * every monitor's {@link monitorWorldOffset}. This is the live mapping the
 * window/render layers consume; re-running it after a reassignment recomputes
 * groups, anchors, and offsets (success-criterion #1 "live reassignment").
 *
 * Insertion order of distinct canvas ids is preserved; monitors keep their input
 * order within a group. Pure — same input always yields the same output.
 */
export const groupByCanvas = (displays: DisplayInput[], bezelPx: number): CanvasGroup[] => {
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

  return order.map((canvasId) => {
    const members = byCanvas.get(canvasId) ?? [];
    const bounds = members.map((m) => m.bounds);
    const anchor = pickAnchor(bounds);
    const monitors: GroupedMonitor[] = members.map((m) => ({
      id: m.id,
      bounds: m.bounds,
      scaleFactor: m.scaleFactor,
      worldOffset: monitorWorldOffset(m.bounds, anchor, bezelPx, bounds),
    }));
    return { canvasId, anchor, monitors };
  });
};
