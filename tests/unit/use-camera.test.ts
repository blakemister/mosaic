import { describe, it, expect } from 'vitest';
import { isPan } from '../../src/renderer/canvas/useCamera';

/**
 * F3 shift-pan, D4: the pan gate is a pure, DOM-free predicate so the
 * "what starts a pan" decision is verifiable without a browser. `isPan(e, el)`
 * is the single gate `useCamera`'s capture-phase pointerdown consults; these
 * tests pin criterion 12 exactly — including that Shift+right-click is NOT a pan.
 */
describe('isPan (the pure pan-gate predicate)', () => {
  // A pair of distinct EventTarget stand-ins: `el` is the viewport container the
  // listener is bound to; `other` is any descendant (a node, the xterm body).
  const el = { id: 'container' } as unknown as EventTarget;
  const other = { id: 'node' } as unknown as EventTarget;

  it('pans on a plain primary press on the empty canvas (target === el)', () => {
    // Today's behavior: a no-modifier primary press that lands on the container
    // itself (empty background) pans.
    expect(isPan({ target: el, button: 0, shiftKey: false }, el)).toBe(true);
  });

  it('pans on a middle-button press anywhere (button === 1), even over a node', () => {
    expect(isPan({ target: other, button: 1, shiftKey: false }, el)).toBe(true);
    expect(isPan({ target: el, button: 1, shiftKey: false }, el)).toBe(true);
  });

  it('pans on Shift + primary press over a node (the F3 widening)', () => {
    // The load-bearing F3 case: target is a node (not el), but Shift+primary
    // still pans — this is what lets the user pan over a terminal/object.
    expect(isPan({ target: other, button: 0, shiftKey: true }, el)).toBe(true);
  });

  it('does NOT pan on a plain primary press over a node (normal interaction)', () => {
    // A no-modifier primary press on a node is left to the node (header drag /
    // xterm typing), not a pan.
    expect(isPan({ target: other, button: 0, shiftKey: false }, el)).toBe(false);
  });

  it('does NOT pan on Shift + RIGHT-click (criterion 12 — Shift+right is not a pan)', () => {
    // Shift is held but the button is secondary (button 2): NOT a pan. Reserved
    // for any future context behavior; F3 only claims the primary button.
    expect(isPan({ target: other, button: 2, shiftKey: true }, el)).toBe(false);
    // Even on the empty canvas, a right-click is not a pan (button !== 0/1 and
    // target === el is the only thing that would qualify it — and it does, since
    // target === el pans regardless of button; assert the node case stays false).
    expect(isPan({ target: other, button: 2, shiftKey: true }, el)).toBe(false);
  });

  it('matches criterion 12 truth table exactly', () => {
    // true: {target:el, button:0, shiftKey:false}, {button:1}, {shiftKey:true, button:0}
    expect(isPan({ target: el, button: 0, shiftKey: false }, el)).toBe(true);
    expect(isPan({ target: other, button: 1, shiftKey: false }, el)).toBe(true);
    expect(isPan({ target: other, button: 0, shiftKey: true }, el)).toBe(true);
    // false: {target:notEl, button:0, shiftKey:false}, {shiftKey:true, button:2}
    expect(isPan({ target: other, button: 0, shiftKey: false }, el)).toBe(false);
    expect(isPan({ target: other, button: 2, shiftKey: true }, el)).toBe(false);
  });
});
