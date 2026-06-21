import { describe, it, expect } from 'vitest';
import {
  INTERACTION_PRECEDENCE,
  isViewportLocked,
  resolveInteraction,
  type InteractionTier,
} from '../../src/shared/interaction';

/**
 * The shared pointer-interaction precedence policy (X-1/X-2): the ONE ordering
 * the whole app obeys, `lock > shift-pan > ctrl-zoom > raise > normal-interact`.
 * F6 owns the skeleton and implements the `lock` (top) and `normal` (bottom)
 * tiers; F3 activates `shift-pan`; ctrl-zoom (F2) and raise (F4) stay dormant
 * until they land. These tests pin BOTH the fixed order and the tier-resolution
 * behavior so a later feature can't silently reorder, drop, or re-activate a tier.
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

  it('falls through to normal-interact for a plain or Ctrl pointerdown (ctrl-zoom/raise still dormant)', () => {
    expect(resolveInteraction({ locked: false })).toBe('normal');
    // ctrl-zoom (F2) and raise (F4) are inert until they land, so an unlocked
    // Ctrl / on-node pointerdown without Shift is still `normal`.
    expect(resolveInteraction({ locked: false, ctrlKey: true })).toBe('normal');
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

  it('every resolved tier is a member of the declared precedence list (totality)', () => {
    const inputs = [
      { locked: true },
      { locked: false },
      { locked: false, shiftKey: true, primaryButton: true },
      { locked: false, shiftKey: true, primaryButton: false },
      { locked: false, shiftKey: true, ctrlKey: true, onNode: true },
    ];
    for (const input of inputs) {
      expect(INTERACTION_PRECEDENCE).toContain(resolveInteraction(input));
    }
  });
});
