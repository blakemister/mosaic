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
  sans: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif',
} as const;

/**
 * Liquid-glass tokens — the single source of truth for the frosted shell chrome
 * (AppBar fill, the wordmark button, the canvas-picker chips, the monitor pips).
 * `glass.ts`'s `glassPanel()` reads these and never hardcodes alphas/radii.
 *
 * Over the FLAT `#0b0d12` void there is nothing behind the bar to refract, so a
 * faint self-supplied sheen (a low-contrast top→bottom gradient) baked INTO the
 * panel is what makes glass read as glass (decision D2). This is chrome-only and
 * deliberately NEVER touches `color.bg` (that would tint the whole canvas).
 */
export const glass = {
  /** Panel fill alpha (0–1), composited over whatever is behind the chrome. */
  fillAlpha: 0.72,
  /** Backdrop blur radius in px (> 0 — what frosts the canvas behind the bar). */
  blur: 14,
  /** Backdrop saturate multiplier (> 1 lets colors behind bleed through richer). */
  saturate: 1.6,
  /** Bright top specular hairline — color + alpha (0–1). */
  specular: 'rgba(255, 255, 255, 0.55)',
  specularAlpha: 0.55,
  /** Soft inner highlight (an inset box-shadow) color. */
  innerHighlight: 'rgba(255, 255, 255, 0.06)',
  /** The baked sheen gradient stops (top → bottom), self-supplied per D2. */
  sheenTop: 'rgba(255, 255, 255, 0.07)',
  sheenBottom: 'rgba(255, 255, 255, 0.0)',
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

/**
 * The shared node-body chrome — the absolute-fill, flex-column box a pane paints
 * inside its node box (BrowserPane / FilesPane). `background` is the one axis the
 * panes legitimately differ on (transparent for the native-overlay browser body,
 * `color.bg` for the DOM files body), so each spreads this and overrides it.
 */
export const paneBodyStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
  background: color.bg,
};

/**
 * The shared thin header/url strip above a pane body (BrowserPane / FilesPane).
 * Height unified to 20 (was drifting 18↔20 across panes). A pane spreads this and
 * overrides nothing structural — it only supplies the strip's text content.
 */
export const paneStripStyle: CSSProperties = {
  flex: '0 0 auto',
  height: 20,
  display: 'flex',
  alignItems: 'center',
  padding: '0 10px',
  background: color.barFill,
  borderBottom: `1px solid ${color.line}`,
  color: color.textDim,
  font: `11px ${font.sans}`,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  userSelect: 'none',
};
