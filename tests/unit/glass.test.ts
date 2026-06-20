import { describe, it, expect } from 'vitest';
import { glassPanel, glassFilter, GLASS_CSS } from '../../src/renderer/styles/glass';
import { color, glass } from '../../src/renderer/styles/theme';

// Feature 1 — the pure glass primitive. No DOM, no Electron; same pure-module
// test pattern as geometry.ts / theme.ts.

describe('glassPanel (F1-5)', () => {
  const panel = glassPanel();

  it('frosts via backdrop-filter blur + saturate from the tokens', () => {
    expect(panel.backdropFilter).toBe(`blur(${glass.blur}px) saturate(${glass.saturate})`);
    expect(panel.backdropFilter).toContain('blur(');
    expect(panel.backdropFilter).toContain('saturate(');
    // The vendor-prefixed twin must match (Electron/Chromium honors -webkit-).
    expect(panel.WebkitBackdropFilter).toBe(panel.backdropFilter);
  });

  it('bakes a self-supplied sheen over the translucent fill (D2)', () => {
    const bg = String(panel.background);
    expect(bg).toContain('linear-gradient'); // the sheen
    expect(bg).toContain(glass.sheenTop); // the bright top stop
    expect(bg).toContain(color.barFill); // composited over the translucent fill
  });

  it('is edge-lit: a top specular hairline + an inset inner highlight', () => {
    expect(panel.borderTop).toBe(`1px solid ${glass.specular}`);
    expect(String(panel.boxShadow)).toContain('inset');
    expect(String(panel.boxShadow)).toContain(glass.innerHighlight);
  });

  it('emits NO hover scale / transform growth (D5 — static glass)', () => {
    // Glass must never introduce elasticity. Assert the absence of any transform
    // key and the absence of a `scale(` anywhere in the emitted values.
    expect(panel.transform).toBeUndefined();
    const flat = JSON.stringify(panel);
    expect(flat).not.toContain('scale(');
    expect(flat).not.toContain('transform');
  });

  it('tints the capsule when given a per-channel fill (active chip/pip)', () => {
    const hue = '#2dd4bf';
    const tinted = glassPanel({ fill: hue });
    expect(String(tinted.background)).toContain(hue);
    // The sheen is still layered on top so the tinted capsule still reads as glass.
    expect(String(tinted.background)).toContain('linear-gradient');
  });

  it('applies a radius only when asked (consumer may own its own)', () => {
    expect(glassPanel().borderRadius).toBeUndefined();
    expect(glassPanel({ radius: 7 }).borderRadius).toBe(7);
  });
});

describe('glassPanel fallback (F1-8 / F1-9)', () => {
  const fallback = glassPanel({ noBlur: true });

  it('omits the backdrop blur entirely when blur is unavailable', () => {
    expect(fallback.backdropFilter).toBeUndefined();
    expect(fallback.WebkitBackdropFilter).toBeUndefined();
  });

  it('still carries the opaque-enough fill so labels stay legible', () => {
    expect(String(fallback.background)).toContain(color.barFill);
  });

  it('still emits no transform (no animation introduced by the fallback)', () => {
    expect(fallback.transform).toBeUndefined();
    expect(JSON.stringify(fallback)).not.toContain('scale(');
  });
});

describe('glassFilter / GLASS_CSS', () => {
  it('glassFilter matches the panel backdrop value', () => {
    expect(glassFilter()).toBe(`blur(${glass.blur}px) saturate(${glass.saturate})`);
  });

  it('GLASS_CSS provides an @supports-not backdrop-filter fallback to barFill', () => {
    expect(GLASS_CSS).toContain('@supports not');
    expect(GLASS_CSS).toContain('backdrop-filter');
    expect(GLASS_CSS).toContain('.mosaic-glass');
    expect(GLASS_CSS).toContain(color.barFill);
  });

  it('GLASS_CSS introduces no animation/transition (D5 / F1-8)', () => {
    expect(GLASS_CSS).not.toContain('transition');
    expect(GLASS_CSS).not.toContain('@keyframes');
    expect(GLASS_CSS).not.toContain('animation');
  });
});
