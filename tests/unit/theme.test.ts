import { describe, it, expect } from 'vitest';
import { color, font, glass } from '../../src/renderer/styles/theme';

// Feature 1 — the typeface swap + glass tokens are guarded here so a future edit
// can't silently re-skin terminals (font.mono) or ship malformed glass.

describe('font tokens (F1-1)', () => {
  it('font.sans leads with Inter and keeps a system fallback', () => {
    expect(font.sans.startsWith('"Inter"')).toBe(true);
    // The system stack must remain as a graceful fallback when Inter is missing.
    expect(font.sans).toContain('system-ui');
    expect(font.sans).toContain('sans-serif');
  });

  it('font.mono is byte-for-byte the original mono stack (terminals untouched)', () => {
    // Absolute value, not a "contains" — a regression guard against re-skinning
    // terminals/micro-labels/readouts/pips via the mono face.
    expect(font.mono).toBe('"Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, monospace');
  });
});

describe('glass tokens (F1-5)', () => {
  it('alpha tokens are in [0, 1]', () => {
    expect(glass.fillAlpha).toBeGreaterThanOrEqual(0);
    expect(glass.fillAlpha).toBeLessThanOrEqual(1);
    expect(glass.specularAlpha).toBeGreaterThanOrEqual(0);
    expect(glass.specularAlpha).toBeLessThanOrEqual(1);
  });

  it('blur is a positive radius and saturate boosts (>= 1)', () => {
    expect(glass.blur).toBeGreaterThan(0);
    expect(glass.saturate).toBeGreaterThanOrEqual(1);
  });

  it('supplies a baked sheen distinct from the flat void (F1-5/D2)', () => {
    // A non-fully-transparent top sheen stop is what makes glass read over
    // `#0b0d12` with nothing behind it to refract.
    expect(glass.sheenTop).not.toBe(glass.sheenBottom);
    expect(glass.sheenTop).toMatch(/rgba\(.+,\s*0?\.\d+\)/); // a non-zero alpha rgba
  });

  it('barFill carries the glass fill alpha (single source of truth)', () => {
    // The bar's translucent fill alpha must match the documented glass token so
    // the contrast invariant (F1-7) is computed against the real composite.
    expect(color.barFill).toContain(String(glass.fillAlpha));
  });
});
