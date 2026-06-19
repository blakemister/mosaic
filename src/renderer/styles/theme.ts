/**
 * Mosaic's shared visual language — the one place the dark instrument-panel
 * palette, the two type faces, and the per-canvas "channel" hues live, so the
 * launch floor-plan, the shell chrome, and the canvas all read as one app. Pure
 * constants (+ tiny pure helpers); imports only React's CSSProperties type.
 *
 * Tokens are kept to what the app actually consumes (no dead palette entries);
 * add one when a real consumer appears.
 */
import type { CSSProperties } from 'react';

/** The instrument-panel palette. */
export const color = {
  /** Canvas void / app background. */
  bg: '#0b0d12',
  /** The bar's frosted fill (a translucent panel floating over the canvas). */
  barFill: 'rgba(15, 18, 26, 0.72)',
  /** Hairline border / divider. */
  line: 'rgba(255, 255, 255, 0.08)',
  /** Primary text. */
  text: '#e6e9ef',
  /** Muted text — secondary data, micro-labels (~5.3:1 over the bar, clears AA). */
  textDim: 'rgba(230, 233, 239, 0.55)',
  /** Accent / interactive. */
  accent: '#3b82f6',
} as const;

/** The two faces: a mono for instrument data, a sans for the wordmark + prose. */
export const font = {
  mono: '"Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, monospace',
  sans: 'system-ui, -apple-system, "Segoe UI", sans-serif',
} as const;

/**
 * Per-canvas "channel" hues, in canvas order — each canvas a monitor patches
 * into reads as a distinct color across the launch floor-plan and the shell
 * strip alike. Cycles when there are more canvases than hues.
 */
export const channelHues = ['#3b82f6', '#2dd4bf', '#f59e0b', '#a78bfa', '#f472b6', '#34d399'] as const;

/** Neutral slate for an unassigned / unknown channel — reads as "off". */
export const CHANNEL_OFF = '#3a4150';

/**
 * The hue for the channel at `index` in canvas order (see `canvasIds`). A
 * negative index (unknown / unassigned) is the neutral "off" slate, so callers
 * can pass `order.indexOf(id)` directly.
 */
export const channelHue = (index: number): string => (index < 0 ? CHANNEL_OFF : channelHues[index % channelHues.length]);

/**
 * Fixed height of the shell instrument bar, in CSS px. The bar OVERLAYS the
 * canvas — it is never inset INTO it (an inset is a different physical size per
 * monitor and breaks cross-DPI seam alignment, lessons #3). A consequence: on a
 * high-DPI monitor a node near the top renders at CSS y = world_y ÷ scaleFactor,
 * which can fall under this height (e.g. the seeded node's header at world y≈40
 * lands at CSS y=32 on a 125% monitor). That overlap is purely cosmetic because
 * the bar's empty regions are pointer-transparent (see AppBar), so the canvas —
 * pan, double-click-to-spawn, and node-header drag — stays usable beneath it.
 */
export const BAR_H = 36;

/** A wide-tracked uppercase mono micro-label — the instrument-panel vernacular. */
export const microLabel: CSSProperties = {
  fontFamily: font.mono,
  fontSize: 9,
  fontWeight: 600,
  letterSpacing: '0.22em',
  textTransform: 'uppercase',
};
