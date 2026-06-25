/**
 * The canvas domain — pure, Electron-free, the source-of-truth shape and its
 * reducer. The main process holds one {@link CanvasState} and applies
 * {@link CanvasAction}s; every renderer mirrors it over IPC. Kept dependency-free
 * (only geometry's {@link Camera}) so the reducer is exhaustively unit-tested.
 */
import { groupByCanvas } from './geometry';
import type { Bounds, Camera, Point, WorldRect } from './geometry';
import { isFiniteNumber, isNonEmptyString } from './ipc-guards';

export type CanvasId = string;
export type NodeId = string;

/** The node kinds a canvas can host. `terminal` is the original; `browser`,
 *  `files`, and `editor` are the v-next owned nodes. */
export type NodeKind = 'terminal' | 'browser' | 'files' | 'editor';

/** The fields EVERY node carries regardless of kind — the only ones the reducer,
 *  geometry, and minimap read, so they stay kind-agnostic. World-space, physical px. */
export type BaseNode = {
  id: NodeId;
  canvasId: CanvasId;
  /** World-space top-left. */
  x: number;
  y: number;
  /** World-space size. */
  width: number;
  height: number;
};

/** A terminal node — owns a PTY (the pane's id). */
export type TerminalNode = BaseNode & { kind: 'terminal'; ptyId: string };
/** A browser node — a native WebContentsView overlay loading `url`. */
export type BrowserNode = BaseNode & { kind: 'browser'; url: string };
/** A file-browser node rooted at `cwd`. */
export type FilesNode = BaseNode & { kind: 'files'; cwd: string };
/** A Monaco editor node editing `path` (absent ⇒ an unsaved scratch buffer). */
export type EditorNode = BaseNode & { kind: 'editor'; path?: string };

/** A node living at world coordinates on a canvas — discriminated on {@link NodeKind}.
 *  Only its own variant carries its resource handle (`ptyId`/`url`/`cwd`/`path`). */
export type CanvasNode = TerminalNode | BrowserNode | FilesNode | EditorNode;

/**
 * The kind-agnostic {@link BaseNode} shape check, shared verbatim by the IPC guard
 * ({@link isCanvasNode}) and the persistence coercer (`coerceNode`): a non-empty
 * `id`/`canvasId`, finite x/y/width/height, and POSITIVE size (no invisible 0×0
 * zombies). Pure; the per-kind/variant logic stays at each call site (they diverge —
 * the coercer injects a `ptyId` and requires an http url, the guard does not).
 */
export const isBaseNodeShape = (r: Record<string, unknown>): boolean =>
  isNonEmptyString(r.id) &&
  isNonEmptyString(r.canvasId) &&
  isFiniteNumber(r.x) &&
  isFiniteNumber(r.y) &&
  isFiniteNumber(r.width) &&
  isFiniteNumber(r.height) &&
  r.width > 0 &&
  r.height > 0;

/**
 * Structural guard for a node arriving over IPC. The renderer is untrusted (it
 * runs arbitrary commands/sites), and `canvas:action` is dispatched into the
 * reducer with no validation, so an `addNode` with an unknown `kind` would land
 * in `nodes` and crash the render (`NODE_BODIES[unknown]` is `undefined`).
 * Validates the discriminant, the base geometry, and the variant's own field.
 */
export const isCanvasNode = (v: unknown): v is CanvasNode => {
  if (typeof v !== 'object' || v === null) return false;
  const n = v as Record<string, unknown>;
  if (!isBaseNodeShape(n)) return false;
  switch (n.kind) {
    case 'terminal':
      return isNonEmptyString(n.ptyId);
    case 'browser':
      return isNonEmptyString(n.url);
    case 'files':
      return typeof n.cwd === 'string'; // '' is valid — the sentinel for "the allowed root"
    case 'editor':
      return n.path === undefined || typeof n.path === 'string';
    default:
      return false; // unknown/missing kind ⇒ reject (a NODE_BODIES[kind] miss crashes the render)
  }
};

/** The whole canvas world: monitor→canvas assignments, per-canvas cameras, nodes. */
export type CanvasState = {
  /** display id → canvas id. */
  assignments: Record<string, CanvasId>;
  /** canvas id → its shared pan/zoom camera. */
  cameras: Record<CanvasId, Camera>;
  /** node id → node. */
  nodes: Record<NodeId, CanvasNode>;
};

/** The shared default camera. Frozen so any accidental in-place mutation fails
 *  fast instead of silently corrupting every canvas that references it. */
export const DEFAULT_CAMERA: Camera = Object.freeze({ panX: 0, panY: 0, zoom: 1 }) as Camera;

/** An empty canvas world. */
export const createCanvasState = (): CanvasState => ({
  assignments: {},
  cameras: {},
  nodes: {},
});

/**
 * Default mosaic bezel inset between adjacent monitors (NVIDIA-Surround style),
 * in physical px. 0 ⇒ a perfectly gapless plane (no hidden strip, no hop when a
 * node crosses a seam). Raise it to model the physical frame gap between screens.
 */
export const DEFAULT_BEZEL_PX = 0;

/** Default spawn size for a new node, in world px (physical). Shared by every spawn
 *  site — the add-menu (CanvasView), a file-open (FilesPane), and the per-monitor
 *  seed (main/index) — so they can't drift apart. */
export const DEFAULT_NODE_W = 800;
export const DEFAULT_NODE_H = 480;

/** A node's draggable header height, in world px. The body fills the box below it. */
export const HEADER_H = 26;

/**
 * A browser node's in-body navigation row (back/forward/reload + address bar),
 * in world px. The native `WebContentsView` overlay is OS-composited ABOVE the
 * DOM, so it must be inset below this strip to leave the (DOM) nav chrome visible
 * — the overlay's top inset is `HEADER_H + BROWSER_NAV_H` for a browser node, vs
 * `HEADER_H` for every other kind. Lives here so CanvasView (which insets the
 * overlay) and BrowserPane (which renders the row) can't drift on its height.
 */
export const BROWSER_NAV_H = 30;

/** A display's geometry the renderer needs to place its world container. */
export type DisplayGeometry = { id: string; bounds: Bounds; scaleFactor: number };

/**
 * An in-flight node drag, broadcast to every window so the one the cursor is
 * currently over can drive it. `grabDX/DY` is the WORLD-space offset from the
 * node's top-left to the cursor at grab time; being monitor-independent, any
 * window can place the node under the cursor with its own physical offset, which
 * is what lets a node cross the bezel onto the next monitor and stay put under
 * the cursor (a single window's pointer capture cannot cross BrowserWindows).
 */
export type DragState = { nodeId: NodeId; grabDX: number; grabDY: number };

/**
 * The full picture pushed to renderers: the logical canvas (source of truth) +
 * the physical displays + the bezel. A renderer combines these (via
 * {@link viewForDisplay}) to compute its window's offset and visible nodes.
 */
export type Scene = {
  canvas: CanvasState;
  displays: DisplayGeometry[];
  bezelPx: number;
  /** False while the launch screen is showing; true once the user enters the workspace. */
  entered: boolean;
  /**
   * When true the workspace is locked to a fixed "default desktop": every
   * viewport mutation (pan, zoom, spawn, node drag, and any future gesture) is
   * suppressed, but terminals stay fully typeable. Session-only — like
   * {@link entered}, it is view chrome, never persisted and never a
   * {@link CanvasAction}. Lock is the TOP of the shared interaction precedence
   * (lock > shift-pan > ctrl-zoom > raise > normal-interact).
   */
  locked: boolean;
  /** The node currently being dragged across windows, or null. */
  drag: DragState | null;
};

/** An empty scene (no displays known yet). */
export const createScene = (): Scene => ({
  canvas: createCanvasState(),
  displays: [],
  bezelPx: DEFAULT_BEZEL_PX,
  entered: false,
  locked: false,
  drag: null,
});

/** Actions the renderer dispatches to mutate the source-of-truth. */
export type CanvasAction =
  | { type: 'assignMonitor'; displayId: string; canvasId: CanvasId }
  | { type: 'setCamera'; canvasId: CanvasId; camera: Camera }
  | { type: 'addNode'; node: CanvasNode }
  | { type: 'moveNode'; id: NodeId; x: number; y: number }
  | { type: 'raiseNode'; id: NodeId }
  | { type: 'removeNode'; id: NodeId }
  | { type: 'removeCanvas'; canvasId: CanvasId; reassignTo: CanvasId };

/**
 * Pure reducer: apply one action and return a NEW state, never mutating the
 * input. A no-op action (e.g. moving a node that's gone) returns the SAME
 * reference so callers can cheaply skip a broadcast.
 */
export const applyCanvasAction = (state: CanvasState, action: CanvasAction): CanvasState => {
  switch (action.type) {
    case 'assignMonitor': {
      const assignments = { ...state.assignments, [action.displayId]: action.canvasId };
      // A monitor's canvas always has a camera; create one on first assignment.
      const cameras = state.cameras[action.canvasId]
        ? state.cameras
        : { ...state.cameras, [action.canvasId]: DEFAULT_CAMERA };
      return { ...state, assignments, cameras };
    }
    case 'setCamera':
      return { ...state, cameras: { ...state.cameras, [action.canvasId]: action.camera } };
    case 'addNode':
      return { ...state, nodes: { ...state.nodes, [action.node.id]: action.node } };
    case 'moveNode': {
      const node = state.nodes[action.id];
      if (!node) return state;
      return { ...state, nodes: { ...state.nodes, [action.id]: { ...node, x: action.x, y: action.y } } };
    }
    case 'raiseNode': {
      // Raise to the top of the canvas's paint order == move the node's key last
      // in the `nodes` Record (render order is `Object.values` insertion order, so
      // later-in-array paints on top — see CanvasView). No numeric z. Paint order is
      // persisted as the nodes-array order for persisted kinds (browser/files/editor +
      // user terminals); auto-seeded `term-<id>` terminals are re-seeded, not persisted.
      const node = state.nodes[action.id];
      if (!node) return state; // unknown/removed id — no-op, same reference
      const keys = Object.keys(state.nodes);
      if (keys[keys.length - 1] === action.id) return state; // already on top — same reference, skips broadcast
      const nodes: Record<NodeId, CanvasNode> = {};
      for (const k of keys) if (k !== action.id) nodes[k] = state.nodes[k];
      nodes[action.id] = node; // reinsert last → highest
      return { ...state, nodes };
    }
    case 'removeNode': {
      if (!state.nodes[action.id]) return state;
      const nodes = { ...state.nodes };
      delete nodes[action.id];
      return { ...state, nodes };
    }
    case 'removeCanvas': {
      // Remove a whole canvas: reassign its monitors to `reassignTo`, drop its
      // camera, and delete every node on it (main tears down those nodes' PTYs/views
      // on this same action). reassignTo === canvasId is a no-op (would orphan it).
      if (action.canvasId === action.reassignTo) return state;
      const monitors = Object.entries(state.assignments).filter(([, c]) => c === action.canvasId);
      const hasNodes = Object.values(state.nodes).some((n) => n.canvasId === action.canvasId);
      if (monitors.length === 0 && !hasNodes && !(action.canvasId in state.cameras)) return state; // nothing to remove
      const assignments = { ...state.assignments };
      for (const [displayId] of monitors) assignments[displayId] = action.reassignTo;
      const cameras = { ...state.cameras };
      delete cameras[action.canvasId];
      // The reassign target now hosts monitors, so it must have a camera.
      if (monitors.length > 0 && !cameras[action.reassignTo]) cameras[action.reassignTo] = DEFAULT_CAMERA;
      const nodes: Record<NodeId, CanvasNode> = {};
      for (const [id, n] of Object.entries(state.nodes)) if (n.canvasId !== action.canvasId) nodes[id] = n;
      return { ...state, assignments, cameras, nodes };
    }
  }
};

/** A window's resolved view of the scene: its canvas, shared camera, world offset, nodes. */
export type DisplayView = {
  canvasId: CanvasId;
  camera: Camera;
  /** This monitor's world offset within its canvas group (bezel included), in physical px. */
  physicalOffset: Point;
  /** This monitor's DPI scale — the renderer divides the world transform by it. */
  scaleFactor: number;
  /** Every node on this window's canvas (rendered in all the canvas's windows). */
  nodes: CanvasNode[];
};

/**
 * Every assigned display tagged with its canvas — the {@link groupByCanvas} input
 * both {@link viewForDisplay} and {@link minimapRects} resolve their monitor world
 * offsets from. Unassigned displays are dropped (they have no canvas to group on).
 */
const assignedInputs = (scene: Scene) =>
  scene.displays
    .filter((d) => scene.canvas.assignments[d.id])
    .map((d) => ({
      id: d.id,
      canvasId: scene.canvas.assignments[d.id] as CanvasId,
      bounds: d.bounds,
      scaleFactor: d.scaleFactor,
    }));

/**
 * Resolve what a window should render: its canvas, the shared camera, its
 * monitor's world offset within the canvas group (so monitors of one canvas show
 * contiguous regions), and all the canvas's nodes. Pure — combines the logical
 * assignments with the physical display geometry via {@link groupByCanvas}.
 * Returns null if the display isn't assigned to a canvas yet.
 */
export const viewForDisplay = (scene: Scene, displayId: string): DisplayView | null => {
  const canvasId = scene.canvas.assignments[displayId];
  if (!canvasId) return null;

  const group = groupByCanvas(assignedInputs(scene), scene.bezelPx).find((g) => g.canvasId === canvasId);
  const monitor = group?.monitors.find((m) => m.id === displayId);

  return {
    canvasId,
    camera: scene.canvas.cameras[canvasId] ?? DEFAULT_CAMERA,
    physicalOffset: monitor?.worldOffset ?? { x: 0, y: 0 },
    scaleFactor: monitor?.scaleFactor ?? 1,
    nodes: Object.values(scene.canvas.nodes).filter((n) => n.canvasId === canvasId),
  };
};

/** The world-space rects the minimap draws for one window's canvas (F5). */
export type MinimapRects = {
  /** The canvas this window is on — its channel hue keys off its {@link canvasIds} index. */
  canvasId: CanvasId;
  /** One faint outline per monitor on THIS canvas, in the PHYSICAL world frame. */
  monitorRects: WorldRect[];
  /** One marker per node on THIS canvas, at its world rect. */
  nodeRects: WorldRect[];
};

/**
 * The pure Scene→world-rects projection the minimap renders (F5). Returns the
 * monitor outlines and node markers for `displayId`'s canvas, both in the SAME
 * physical-px world frame the renderer uses — or null for an unassigned display
 * ({@link viewForDisplay} parity, F5-AC8). Crucially the monitor outlines are
 * placed via {@link groupByCanvas}'s `worldOffset` + `bounds × scaleFactor`
 * (PHYSICAL frame, F5-D6), NOT via `layoutMonitors`' DIP scaling — node markers
 * are physical-px world coords, so a DIP frame would drift markers off outlines
 * on any mixed-DPI rig. The live current-viewport rect is layered on at render
 * time (it depends on the window's inner size), so it is not part of this pure,
 * memoizable projection. Electron-free — unit-tested without React.
 */
export const minimapRects = (scene: Scene, displayId: string): MinimapRects | null => {
  const canvasId = scene.canvas.assignments[displayId];
  if (!canvasId) return null;

  const group = groupByCanvas(assignedInputs(scene), scene.bezelPx).find((g) => g.canvasId === canvasId);
  const monitorRects: WorldRect[] = (group?.monitors ?? []).map((m) => ({
    id: m.id,
    x: m.worldOffset.x,
    y: m.worldOffset.y,
    width: m.bounds.width * m.scaleFactor,
    height: m.bounds.height * m.scaleFactor,
  }));

  const nodeRects: WorldRect[] = Object.values(scene.canvas.nodes)
    .filter((n) => n.canvasId === canvasId)
    .map((n) => ({ id: n.id, x: n.x, y: n.y, width: n.width, height: n.height }));

  return { canvasId, monitorRects, nodeRects };
};

/**
 * The canvases in stable order — every canvas that has a camera or a monitor
 * patched to it, de-duplicated. A canvas's index here is its "channel number",
 * which the launch floor-plan and the shell strip both turn into a color (see
 * the renderer's `channelHue`), so one canvas reads as the same hue everywhere.
 */
export const canvasIds = (canvas: CanvasState): CanvasId[] => [
  ...new Set<CanvasId>([...Object.keys(canvas.cameras), ...Object.values(canvas.assignments)]),
];

/**
 * The next free `canvas-N` id given the ids already in use — the smallest N (from
 * 1) whose id isn't taken. Shared by the launch screen and the shell picker so
 * "patch a monitor to a fresh canvas" derives the same id in both, skipping no
 * lower free number even when a non-`canvas-N` id (e.g. the default 'main') exists.
 */
export const nextCanvasId = (ids: readonly CanvasId[]): CanvasId => {
  const taken = new Set(ids);
  let i = 1;
  while (taken.has(`canvas-${i}`)) i += 1;
  return `canvas-${i}`;
};

/** One physical monitor's slot in the live monitor strip. */
export type MonitorSlot = {
  /** The display's id. */
  id: string;
  /** The canvas it's patched to, or null if unassigned. */
  canvasId: CanvasId | null;
  /** Its channel index in {@link canvasIds} order (−1 if unassigned) → its hue. */
  channelIndex: number;
  /** True for the window asking — the "you are here" slot. */
  isCurrent: boolean;
};

/**
 * The live monitor strip for one window: every present display in arrangement
 * order, each tagged with the canvas it's patched to (and that canvas's channel
 * index), and whether it's THIS window's monitor. The strip's length is the live
 * monitor count, so it grows/shrinks on hotplug. Pure — derived only from the
 * broadcast scene, so the indicator updates whenever a new scene is pushed.
 */
export const monitorStrip = (scene: Scene, currentDisplayId: string): MonitorSlot[] => {
  const order = canvasIds(scene.canvas);
  return scene.displays.map((d) => {
    const canvasId = scene.canvas.assignments[d.id] ?? null;
    return {
      id: d.id,
      canvasId,
      channelIndex: canvasId ? order.indexOf(canvasId) : -1,
      isCurrent: d.id === currentDisplayId,
    };
  });
};
