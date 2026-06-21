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
 * order but inert until their feature lands: with no gesture active a pointerdown
 * falls through to `normal`. When F2/F3/F4 land they flip their tier on by
 * widening this pure function — never by adding a contradictory guard elsewhere.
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
  /** Shift held — reserved for F3 shift-pan (inert until F3 lands). */
  shiftKey?: boolean;
  /** Ctrl held — reserved for F2 ctrl-zoom (inert until F2 lands). */
  ctrlKey?: boolean;
  /** A canvas node was hit (vs empty canvas) — reserved for F2/F4 (inert for now). */
  onNode?: boolean;
};

/**
 * Resolve a pointerdown to its winning {@link InteractionTier} per the fixed
 * precedence. Pure and total. Today only `lock` (top) and `normal` (bottom) are
 * active; the middle tiers are wired but dormant until F2/F3/F4 enable them, so a
 * non-locked pointerdown always resolves to `normal` for now.
 */
export const resolveInteraction = (input: InteractionInput): InteractionTier => {
  // Tier 0 — LOCK: master gate, wins ahead of every gesture.
  if (input.locked) return 'lock';
  // Tiers 1–3 (shift-pan / ctrl-zoom / raise) are dormant until F3/F2/F4 land.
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
