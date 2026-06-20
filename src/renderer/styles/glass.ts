/**
 * The vendored, zero-dependency "liquid glass" primitive (Feature 1, decision
 * D1). A pure `glassPanel(opts) -> CSSProperties` helper plus a `GLASS_CSS`
 * template-literal block, matching the repo's house style (inline `CSSProperties`
 * + per-component `<style>` blocks — no CSS files, no Tailwind, no SVG filters).
 *
 * Why not the npm `liquid-glass-react` package (D1): it wraps children in an
 * interactive `<div>` and uses SVG `feDisplacementMap` filters, both of which
 * collide with the AppBar's `pointerEvents:'none'` click-through contract and the
 * perf rule keeping glass off the canvas hot path. This primitive is CSS-only and
 * adds NO pointer-events or transforms of its own — it is a pure style object.
 *
 * Visibility over the flat `#0b0d12` void (D2): there is nothing behind the bar
 * to refract, so a faint self-supplied sheen gradient is baked INTO the panel
 * background. Tokens live in `theme.ts` (`glass`); this module never hardcodes
 * alphas/radii. Pure and Electron-free, so it is unit-testable like `theme.ts` /
 * `geometry.ts`.
 *
 * NOTE (D5): glass is STATIC frosted glass — `glassPanel()` emits no `scale(` /
 * `transform` growth and no hover state. The existing `.mosaic-chip` /
 * `.mosaic-brand` color/border/`:focus-visible` transitions (AppBar.tsx) are
 * untouched and remain the only motion.
 */
import type { CSSProperties } from 'react';
import { color, glass } from './theme';

export type GlassOpts = {
  /**
   * The translucent base fill the sheen layers over. Defaults to `color.barFill`
   * (which already carries `glass.fillAlpha`). Pass a per-channel hue (e.g. an
   * active chip/pip) to tint the capsule.
   */
  fill?: string;
  /** Corner radius in px. Omitted when the consumer sets its own `borderRadius`. */
  radius?: number;
  /**
   * Fallback path (F1-8/F1-9): when `backdrop-filter` is unavailable or the user
   * prefers reduced motion, omit the blur/saturate and lean on the opaque-enough
   * fill so labels stay legible. The `GLASS_CSS` `@supports` branch is the
   * runtime guard; this flag lets a consumer (or a test) request the same path
   * deterministically.
   */
  noBlur?: boolean;
};

/**
 * The baked sheen + base fill (D2). A subtle top→bottom highlight gradient laid
 * OVER the translucent `fill`, so the panel reads as glass even over the flat
 * void with nothing behind it to refract.
 */
const sheenBackground = (fill: string): string =>
  `linear-gradient(180deg, ${glass.sheenTop} 0%, ${glass.sheenBottom} 60%), ${fill}`;

/** `backdrop-filter` value: blur + saturate, from the tokens. */
export const glassFilter = (): string => `blur(${glass.blur}px) saturate(${glass.saturate})`;

/**
 * The pure glass primitive: given the tokens (and a few opts) returns the inline
 * `CSSProperties` for a frosted, specular-edged panel. Deterministic — no DOM,
 * no Electron, no hover/transform (D5).
 */
export const glassPanel = (opts: GlassOpts = {}): CSSProperties => {
  const fill = opts.fill ?? color.barFill;
  const base: CSSProperties = {
    // Baked sheen over the translucent fill so glass is visible over `#0b0d12`.
    background: sheenBackground(fill),
    // A bright top specular hairline + a soft inner highlight (inset). Glass is
    // edge-lit; the top border catches the "light".
    borderTop: `1px solid ${glass.specular}`,
    boxShadow: `inset 0 1px 0 ${glass.innerHighlight}`,
  };
  if (opts.radius !== undefined) base.borderRadius = opts.radius;
  if (opts.noBlur) {
    // Fallback: no backdrop-filter — the opaque-enough fill carries legibility.
    return base;
  }
  const filter = glassFilter();
  return {
    ...base,
    backdropFilter: filter,
    WebkitBackdropFilter: filter,
  };
};

/**
 * Component-level glass rules: the `@supports not (backdrop-filter)` fallback
 * (F1-9) that drops blur-dependent panels back to the opaque-enough `barFill` so
 * chrome never becomes unreadable where `backdrop-filter` is unsupported. Drop
 * this into a component's existing `<style>` block; tag panels with
 * `className="mosaic-glass"`. Adds NO animation (D5/F1-8).
 */
export const GLASS_CSS = `
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .mosaic-glass { background: ${color.barFill} !important; }
}
`;
