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
 * tiers; the middle tiers are declared but dormant until F2/F3/F4 land. These
 * tests pin BOTH the fixed order and the locked-bails behavior so a later feature
 * can't silently reorder or drop the lock tier.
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

  it('falls through to normal-interact when unlocked (middle tiers dormant pre-F2/F3/F4)', () => {
    expect(resolveInteraction({ locked: false })).toBe('normal');
    // The middle-tier modifiers are inert until their feature lands, so an
    // unlocked pointerdown — with or without Shift/Ctrl — is still `normal`.
    expect(resolveInteraction({ locked: false, shiftKey: true })).toBe('normal');
    expect(resolveInteraction({ locked: false, ctrlKey: true })).toBe('normal');
    expect(resolveInteraction({ locked: false, onNode: true })).toBe('normal');
  });

  it('isViewportLocked is true iff the winning tier is lock', () => {
    expect(isViewportLocked({ locked: true })).toBe(true);
    expect(isViewportLocked({ locked: true, ctrlKey: true })).toBe(true);
    expect(isViewportLocked({ locked: false })).toBe(false);
    expect(isViewportLocked({ locked: false, shiftKey: true })).toBe(false);
  });

  it('every resolved tier is a member of the declared precedence list (totality)', () => {
    const inputs = [
      { locked: true },
      { locked: false },
      { locked: false, shiftKey: true, ctrlKey: true, onNode: true },
    ];
    for (const input of inputs) {
      expect(INTERACTION_PRECEDENCE).toContain(resolveInteraction(input));
    }
  });
});
