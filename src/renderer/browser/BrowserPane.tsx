import { type CSSProperties, memo, useEffect, useState } from 'react';
import type { NodeId } from '@shared/canvas';
import type { BrowserState } from '@shared/types';
import { color, font } from '../styles/theme';

/**
 * The renderer body for a `browser` node. The REAL pixels are the native
 * `WebContentsView` overlay, painted by main and positioned over this node's body
 * box via `overlayBounds` (the renderer is the sole evaluator — see CanvasView's
 * `pushOverlayBounds`). So this DOM body is a TRANSPARENT placeholder: it occupies
 * the node's body box and lets the native overlay show THROUGH it. The view's
 * lifecycle is main-driven and keyed to the node id (created on `addNode`,
 * destroyed on `removeNode`), so this component never creates or destroys it — an
 * unmount on monitor reassignment must keep the live page state.
 *
 * It subscribes to `browser:state` (filtered by id, ref-held handler — MIRRORS
 * usePty.ts) only to show a thin title/url strip, so the node reads as a browser
 * even before/behind the overlay paints.
 *
 * T5.8: gesture passthrough — Shift-pan / Ctrl-zoom started OVER the opaque native
 * view are swallowed today. The pointer-capture story (a transparent always-on-top
 * capture layer, or detach-on-gesture) is a separate task; deliberately NOT setting
 * `pointerEvents` here so this slice doesn't half-build it.
 */
const BrowserPaneView = ({ id }: { id: NodeId }) => {
  const [state, setState] = useState<BrowserState | null>(null);

  // Subscribe to this node's state pushes, filtered by id (MIRRORS usePty.ts —
  // re-subscribes only on `id`). `setState` is referentially stable, so it is the
  // handler directly; no ref indirection is needed (usePty holds a ref only
  // because ITS handlers arrive as changing props).
  useEffect(() => {
    const off = window.mosaic.browser.onState((s) => {
      if (s.id === id) setState(s);
    });
    return off;
  }, [id]);

  const label = state?.title || state?.url || 'Loading…';

  return (
    <div style={bodyStyle}>
      {/* A thin chrome strip above the (transparent) overlay area — the only DOM
          the renderer paints for a browser node. The native view paints below it. */}
      <div style={stripStyle} title={state?.url}>
        {label}
      </div>
    </div>
  );
};

/** Transparent so the native overlay shows through; the strip is the only paint. */
const bodyStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
  background: 'transparent',
};

const stripStyle: CSSProperties = {
  flex: '0 0 auto',
  height: 18,
  display: 'flex',
  alignItems: 'center',
  padding: '0 8px',
  background: color.barFill,
  borderBottom: `1px solid ${color.line}`,
  color: color.textDim,
  font: `11px ${font.sans}`,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  userSelect: 'none',
};

/**
 * Memoized on `id` (its only, stable prop): CanvasView re-renders on every
 * camera/drag broadcast, but a browser body must not reconcile per frame — only
 * the outer node div's transform and the native overlay's bounds move.
 */
export const BrowserPane = memo(BrowserPaneView);
