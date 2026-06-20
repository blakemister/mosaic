import { describe, it, expect } from 'vitest';
import { color, glass } from '../../src/renderer/styles/theme';

// Feature 1 — F1-7. Codify the `theme.ts` "textDim ~5.3:1 over the bar" claim as
// an enforced WCAG-AA invariant against the FINAL glass alpha, so a future glass
// tweak that drops contrast below AA fails CI rather than shipping unreadable
// chrome. Pure color math, no DOM.

type RGB = { r: number; g: number; b: number };

const parse = (c: string): RGB & { a: number } => {
  const hex = c.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/i);
  if (!rgba) throw new Error(`unparseable color: ${c}`);
  return { r: +rgba[1], g: +rgba[2], b: +rgba[3], a: rgba[4] === undefined ? 1 : +rgba[4] };
};

/** Composite a (possibly translucent) source over an opaque destination. */
const over = (src: string, dst: RGB): RGB => {
  const s = parse(src);
  return {
    r: s.r * s.a + dst.r * (1 - s.a),
    g: s.g * s.a + dst.g * (1 - s.a),
    b: s.b * s.a + dst.b * (1 - s.a),
  };
};

/** WCAG relative luminance of an opaque color. */
const luminance = ({ r, g, b }: RGB): number => {
  const lin = (v: number): number => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

/** WCAG contrast ratio between two opaque colors. */
const contrast = (a: RGB, b: RGB): number => {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
};

// The effective panel background a label sits on: the translucent barFill
// composited over the canvas void, then the WORST CASE for light text — the
// brightest the panel gets — with the baked top sheen stop layered on (the sheen
// lightens the panel, which lowers contrast for light-on-dark text).
const voidRgb = parse(color.bg);
const panelNoSheen = over(color.barFill, voidRgb);
const panelWithSheen = over(glass.sheenTop, panelNoSheen);

describe('chrome contrast over the final glass alpha (F1-7)', () => {
  it('color.text clears WCAG AA (>= 4.5:1) on the glass panel', () => {
    const textRgb = over(color.text, panelWithSheen); // text is opaque, but composite is safe
    expect(contrast(textRgb, panelWithSheen)).toBeGreaterThanOrEqual(4.5);
  });

  it('color.textDim clears WCAG AA (>= 4.5:1) on the glass panel', () => {
    // textDim is translucent — composite it over the panel before measuring.
    const dimRgb = over(color.textDim, panelWithSheen);
    const ratio = contrast(dimRgb, panelWithSheen);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    // Codify the documented "~5.3:1 over the bar" floor (measured WITHOUT sheen).
    const dimNoSheen = over(color.textDim, panelNoSheen);
    expect(contrast(dimNoSheen, panelNoSheen)).toBeGreaterThanOrEqual(5.0);
  });
});
