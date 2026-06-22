import { describe, it, expect } from 'vitest';
import {
  INTERACTION_PRECEDENCE,
  isViewportLocked,
  resolveInteraction,
  shouldRaiseOnPointerDown,
  type InteractionTier,
} from '../../src/shared/interaction';

/**
 * The shared pointer-interaction precedence policy (X-1/X-2): the ONE ordering
 * the whole app obeys, `lock > shift-pan > ctrl-zoom > raise > normal-interact`.
 * F6 owns the skeleton and implements the `lock` (top) and `normal` (bottom)
 * tiers; F3 activates `shift-pan`; F2 activates `ctrl-zoom`; raise (F4) stays
 * dormant until it lands. These tests pin BOTH the fixed order and the
 * tier-resolution behavior so a later feature can't silently reorder, drop, or
 * re-activate a tier.
 */
describe('interaction precedence policy', () => {
  it('declares the fixed precedence order, lock first and normal last', () => {
    expect(INTERACTION_PRECEDENCE).toEqual<InteractionTier[]>([
      'lock',
      'shift-pan',
      'ctrl-zoom',
      'raise',
      'normal',
    ]);
    // Lock is the strict top of the order; normal the strict bottom.
    expect(INTERACTION_PRECEDENCE[0]).toBe('lock');
    expect(INTERACTION_PRECEDENCE[INTERACTION_PRECEDENCE.length - 1]).toBe('normal');
  });

  it('resolves to lock whenever locked, regardless of any modifier (lock wins outright)', () => {
    // Lock must beat every other would-be tier — even when a future gesture's
    // modifier is also held, lock is still the winner (precedence top).
    expect(resolveInteraction({ locked: true })).toBe('lock');
    expect(resolveInteraction({ locked: true, shiftKey: true })).toBe('lock');
    expect(resolveInteraction({ locked: true, ctrlKey: true })).toBe('lock');
    expect(resolveInteraction({ locked: true, shiftKey: true, ctrlKey: true, onNode: true })).toBe('lock');
  });

  it('resolves an unlocked Shift + primary pointerdown to shift-pan (F3 active)', () => {
    // F3 is live: Shift + primary button pans even over a node. The primary
    // button is required — Shift + a non-primary button is NOT shift-pan.
    expect(resolveInteraction({ locked: false, shiftKey: true, primaryButton: true })).toBe('shift-pan');
    // primaryButton defaults to true when the caller carries no button info.
    expect(resolveInteraction({ locked: false, shiftKey: true })).toBe('shift-pan');
    // Shift + right-click (non-primary) is NOT a pan — falls through to normal.
    expect(resolveInteraction({ locked: false, shiftKey: true, primaryButton: false })).toBe('normal');
  });

  it('resolves an unlocked Ctrl + primary pointerdown ON A NODE to ctrl-zoom (F2 active)', () => {
    // F2 is live: Ctrl + primary press on a node flies + fits the camera to it.
    expect(resolveInteraction({ locked: false, ctrlKey: true, primaryButton: true, onNode: true })).toBe('ctrl-zoom');
    // primaryButton defaults to true when the caller carries no button info.
    expect(resolveInteraction({ locked: false, ctrlKey: true, onNode: true })).toBe('ctrl-zoom');
  });

  it('Ctrl-zoom requires BOTH a node hit and the primary button', () => {
    // Ctrl on EMPTY canvas (no node) is left to normal pan — not a zoom.
    expect(resolveInteraction({ locked: false, ctrlKey: true, primaryButton: true })).toBe('normal');
    // Ctrl + RIGHT-click on a node is NOT a zoom (mirrors Shift+right is not a pan).
    expect(resolveInteraction({ locked: false, ctrlKey: true, primaryButton: false, onNode: true })).toBe('normal');
  });

  it('shift-pan outranks ctrl-zoom: Ctrl+Shift+primary on a node resolves to shift-pan', () => {
    // Precedence: lock > shift-pan > ctrl-zoom > raise > normal. With both
    // modifiers held, the higher tier (shift-pan) wins.
    expect(
      resolveInteraction({ locked: false, shiftKey: true, ctrlKey: true, primaryButton: true, onNode: true }),
    ).toBe('shift-pan');
  });

  it('falls through to normal-interact for a plain pointerdown (raise still dormant)', () => {
    expect(resolveInteraction({ locked: false })).toBe('normal');
    // raise (F4) is inert until it lands, so an unlocked plain on-node press is
    // still `normal` (no Ctrl/Shift modifier to claim a higher tier).
    expect(resolveInteraction({ locked: false, onNode: true })).toBe('normal');
    expect(resolveInteraction({ locked: false, primaryButton: true })).toBe('normal');
  });

  it('lock still beats shift-pan: a locked Shift+primary press resolves to lock', () => {
    // Precedence top: even with F3 active, lock wins outright over shift-pan.
    expect(resolveInteraction({ locked: true, shiftKey: true, primaryButton: true })).toBe('lock');
  });

  it('isViewportLocked is true iff the winning tier is lock (shift-pan is not lock)', () => {
    expect(isViewportLocked({ locked: true })).toBe(true);
    expect(isViewportLocked({ locked: true, ctrlKey: true })).toBe(true);
    expect(isViewportLocked({ locked: false })).toBe(false);
    // shift-pan resolves to a non-lock tier, so the viewport is NOT locked.
    expect(isViewportLocked({ locked: false, shiftKey: true, primaryButton: true })).toBe(false);
  });

  it('raise stays dormant in resolveInteraction — F4 dispatches from the node handlers, not the gate', () => {
    // F4's raise is NOT routed through resolveInteraction (that would clash with the
    // pinned dormant-raise contract above); it dispatches from CanvasView's node
    // wrapper / startDrag. So a plain on-node press must still resolve to `normal`
    // here, leaving the wrapper handler — not the capture gate — to own the raise.
    expect(resolveInteraction({ locked: false, onNode: true, primaryButton: true })).toBe('normal');
  });

  it('every resolved tier is a member of the declared precedence list (totality)', () => {
    const inputs = [
      { locked: true },
      { locked: false },
      { locked: false, shiftKey: true, primaryButton: true },
      { locked: false, shiftKey: true, primaryButton: false },
      { locked: false, ctrlKey: true, primaryButton: true, onNode: true },
      { locked: false, ctrlKey: true, primaryButton: true },
      { locked: false, shiftKey: true, ctrlKey: true, onNode: true },
    ];
    for (const input of inputs) {
      expect(INTERACTION_PRECEDENCE).toContain(resolveInteraction(input));
    }
  });
});

/**
 * F4 raise gate (D-Q4): the pure decision behind the node-wrapper / startDrag
 * raise. Fires only on a plain left-button press; defers to the higher tiers by
 * skipping when Shift (shift-pan) or Ctrl (ctrl-zoom) is held, and never on a
 * middle/right (non-primary) button. Tested without a DOM so the policy is pinned.
 */
describe('shouldRaiseOnPointerDown (F4 raise gate)', () => {
  it('raises on a plain left-button press (no modifiers)', () => {
    expect(shouldRaiseOnPointerDown({ button: 0, shiftKey: false, ctrlKey: false })).toBe(true);
  });

  it('does NOT raise when Shift is held — shift-pan outranks raise (AC6)', () => {
    expect(shouldRaiseOnPointerDown({ button: 0, shiftKey: true, ctrlKey: false })).toBe(false);
  });

  it('does NOT raise when Ctrl is held — ctrl-zoom outranks raise (AC6)', () => {
    expect(shouldRaiseOnPointerDown({ button: 0, shiftKey: false, ctrlKey: true })).toBe(false);
  });

  it('does NOT raise on the middle (1) or right (2) button (AC6, D-Q4)', () => {
    expect(shouldRaiseOnPointerDown({ button: 1, shiftKey: false, ctrlKey: false })).toBe(false);
    expect(shouldRaiseOnPointerDown({ button: 2, shiftKey: false, ctrlKey: false })).toBe(false);
  });

  it('a non-primary button with a modifier also does not raise', () => {
    expect(shouldRaiseOnPointerDown({ button: 2, shiftKey: true, ctrlKey: false })).toBe(false);
    expect(shouldRaiseOnPointerDown({ button: 1, shiftKey: false, ctrlKey: true })).toBe(false);
  });
});
