/**
 * The shared pointer-interaction precedence policy — pure, Electron-free, and
 * unit-tested, so the ONE ordering the whole app obeys lives in one place rather
 * than scattered across event handlers (the X-1/X-2 "single choke point" rule).
 *
 * The order is fixed: `lock > shift-pan > ctrl-zoom > raise > normal-interact`.
 * Each pointerdown resolves to exactly one {@link InteractionTier}; the gate in
 * `useCamera.ts`'s capture-phase `onPointerDown` consults this and acts on the
 * winning tier. Lock is the TOP — when the workspace is locked every viewport
 * mutation is suppressed, ahead of all the gesture tiers.
 *
 * F6 owns this skeleton and implements the `lock` and `normal` tiers. The middle
 * tiers (shift-pan F3, ctrl-zoom F2, raise F4) are declared here in precedence
 * order; each is inert until its feature lands. When F2/F3/F4 land they flip their
 * tier on by widening this pure function — never by adding a contradictory guard
 * elsewhere. F3 (shift-pan) and F2 (ctrl-zoom) are now live: a Shift + primary
 * pointerdown resolves to `shift-pan` (pan even over a terminal/object); a Ctrl +
 * primary pointerdown ON A NODE resolves to `ctrl-zoom` (fly + fit to the node).
 */

/** The interaction tiers, highest precedence first. */
export type InteractionTier = 'lock' | 'shift-pan' | 'ctrl-zoom' | 'raise' | 'normal';

/** The fixed precedence order, exported so the gate (and tests) share one list. */
export const INTERACTION_PRECEDENCE: readonly InteractionTier[] = [
  'lock',
  'shift-pan',
  'ctrl-zoom',
  'raise',
  'normal',
] as const;

/** What a pointerdown carries that the precedence policy needs to decide a tier. */
export type InteractionInput = {
  /** The view-lock flag (F6) — when true, lock wins outright. */
  locked: boolean;
  /** Shift held — drives F3 shift-pan (live). */
  shiftKey?: boolean;
  /** Ctrl held — drives F2 ctrl-zoom (live). */
  ctrlKey?: boolean;
  /**
   * The primary (left) mouse button is the one pressed. F3 shift-pan only fires
   * on the primary button, so Shift+right-click is NOT a pan. Treated as true
   * when omitted so callers that don't carry button info still resolve sensibly;
   * the gate always passes it explicitly.
   */
  primaryButton?: boolean;
  /** A canvas node was hit (vs empty canvas) — drives F2 ctrl-zoom; reserved for F4. */
  onNode?: boolean;
};

/**
 * Resolve a pointerdown to its winning {@link InteractionTier} per the fixed
 * precedence. Pure and total. `lock` (top), `shift-pan` (F3), `ctrl-zoom` (F2),
 * and `normal` (bottom) are active; `raise` (F4) remains dormant until it lands,
 * so a plain pointerdown still resolves to `normal`.
 */
export const resolveInteraction = (input: InteractionInput): InteractionTier => {
  // Tier 0 — LOCK: master gate, wins ahead of every gesture.
  if (input.locked) return 'lock';
  // Tier 1 — SHIFT-PAN (F3): Shift + primary button pans even over a node.
  // Defaults `primaryButton` to true so a caller omitting button info (no
  // resolvable button) still treats a Shift press as a pan; the gate passes it
  // explicitly, so Shift+right-click (primaryButton:false) is NOT a pan.
  if (input.shiftKey && (input.primaryButton ?? true)) return 'shift-pan';
  // Tier 2 — CTRL-ZOOM (F2): Ctrl + primary button ON A NODE flies the camera to
  // fit that node. Ranks BELOW shift-pan (so Shift wins a Ctrl+Shift press) and
  // requires a node hit — a Ctrl press on empty canvas is left to normal pan.
  // Shift+right-click is not a pan, and Ctrl+right-click is likewise not a zoom.
  if (input.ctrlKey && (input.primaryButton ?? true) && input.onNode) return 'ctrl-zoom';
  // Tier 3 (raise) is dormant until F4 lands.
  // Tier 4 — NORMAL-INTERACT.
  return 'normal';
};

/**
 * Whether a pointerdown should suppress ALL viewport mutation. True iff the
 * winning tier is `lock`. The gate early-returns on this; `CanvasView`'s spawn /
 * node-drag handlers consult the same `locked` flag for the same reason.
 */
export const isViewportLocked = (input: InteractionInput): boolean =>
  resolveInteraction(input) === 'lock';

/** The pointerdown fields F4's raise gate inspects — DOM-free so it is unit-testable. */
export type RaisePointerInput = {
  /** Which mouse button fired (`PointerEvent.button`): 0 = primary/left. */
  button: number;
  /** Shift held — reserved for shift-pan, which outranks raise. */
  shiftKey: boolean;
  /** Ctrl held — reserved for ctrl-zoom, which outranks raise. */
  ctrlKey: boolean;
};

/**
 * F4 raise gate (pure, D-Q4): raise the clicked node to the front only on a
 * plain left-button press. Defers to higher-precedence siblings by skipping when
 * a modifier reserved for them is held — Shift (shift-pan) or Ctrl (ctrl-zoom) —
 * and never fires on a non-primary (middle/right) button. The full precedence is
 * `lock > shift-pan > ctrl-zoom > raise > normal`; this guard is written so a lock
 * check (Feature 6) wraps it at the call site. Raise dispatches from CanvasView's
 * node handlers, NOT through {@link resolveInteraction} (which keeps a plain on-node
 * press at `normal` so the wrapper handler — not the gate — owns the raise).
 */
export const shouldRaiseOnPointerDown = ({ button, shiftKey, ctrlKey }: RaisePointerInput): boolean =>
  button === 0 && !shiftKey && !ctrlKey;
