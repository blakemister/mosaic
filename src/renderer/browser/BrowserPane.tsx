import { type CSSProperties, type FormEvent, memo, useEffect, useState } from 'react';
import { BROWSER_NAV_H, type NodeId } from '@shared/canvas';
import type { BrowserState } from '@shared/types';
import { paneBodyStyle, color, font } from '../styles/theme';

/**
 * The renderer body for a `browser` node. The REAL page pixels are the native
 * `WebContentsView` overlay, painted by main and positioned over this node's body
 * box via `overlayBounds` (the renderer is the sole evaluator — see CanvasView's
 * `pushOverlayBounds`). The view is inset below a `BROWSER_NAV_H` strip so this
 * DOM nav row (back/forward/reload + address bar + loading) sits ABOVE it — a
 * native view is OS-composited over the DOM, so nav chrome can only live in a
 * region the view doesn't cover. Below the row the body is transparent so the
 * overlay shows through.
 *
 * The view's lifecycle is main-driven and keyed to the node id (created on
 * `addNode`, destroyed on `removeNode`); this component never creates or destroys
 * it. The nav verbs (goBack/goForward/reload/navigate) steer the EXISTING view by
 * id over IPC. State (url/title/nav flags/loading) arrives on `browser:state`
 * (filtered by id) and drives the row.
 *
 * NOTE: navigating updates the LIVE view; the node's persisted `url` (its spawn
 * address) is unchanged, so a reload of the app reopens the spawn url — persisting
 * the navigated url is a separate follow-up (needs a store action).
 */
const BrowserPaneView = ({ id }: { id: NodeId }) => {
  const [state, setState] = useState<BrowserState | null>(null);
  // The address bar's editable draft + whether the user is editing it (so an
  // incoming state push doesn't clobber what they're typing).
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);

  // Subscribe to this node's state pushes, filtered by id (MIRRORS usePty.ts —
  // re-subscribes only on `id`). setState is referentially stable.
  useEffect(() => {
    const off = window.mosaic.browser.onState((s) => {
      if (s.id === id) setState(s);
    });
    return off;
  }, [id]);

  // Mirror the live url into the address bar UNLESS the user is editing it.
  useEffect(() => {
    if (!editing) setDraft(state?.url ?? '');
  }, [state?.url, editing]);

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const raw = draft.trim();
    if (!raw) return;
    // Bare "example.com" → https://example.com; main re-validates http(s) and drops
    // anything else, so a typo can't steer the guest to a privileged scheme. `editing`
    // stays true (the input keeps focus) so an incoming state push doesn't clobber the
    // bar until the user clicks away (onBlur) — then it resyncs to the live url.
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    window.mosaic.browser.navigate({ id, url });
  };

  return (
    <div style={bodyStyle}>
      <style>{SPIN_CSS}</style>
      {/* The nav row — exactly BROWSER_NAV_H tall (border-box) so it lines up with
          the native overlay's top inset. This is the only opaque DOM the pane paints. */}
      <form style={navRowStyle} onSubmit={submit}>
        <button
          type="button"
          style={navBtnStyle(!state?.canGoBack)}
          disabled={!state?.canGoBack}
          aria-label="Back"
          title="Back"
          onClick={() => window.mosaic.browser.goBack(id)}
        >
          ‹
        </button>
        <button
          type="button"
          style={navBtnStyle(!state?.canGoForward)}
          disabled={!state?.canGoForward}
          aria-label="Forward"
          title="Forward"
          onClick={() => window.mosaic.browser.goForward(id)}
        >
          ›
        </button>
        <button
          type="button"
          style={navBtnStyle(false)}
          aria-label="Reload"
          title="Reload"
          onClick={() => window.mosaic.browser.reload(id)}
        >
          ⟳
        </button>
        <input
          style={addressStyle}
          value={draft}
          spellCheck={false}
          aria-label="Address"
          placeholder="Enter a URL"
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => {
            setEditing(true);
            e.currentTarget.select();
          }}
          onBlur={() => setEditing(false)}
        />
        {/* Loading spinner — visible only mid-navigation (did-start→did-stop). */}
        <span
          data-browser-loading={state?.loading ? '1' : '0'}
          aria-hidden
          style={{ ...spinnerStyle, visibility: state?.loading ? 'visible' : 'hidden' }}
        />
      </form>
    </div>
  );
};

/** The shared pane body, but TRANSPARENT below the nav row so the native overlay
 *  shows through (the nav row is the only DOM this pane paints). */
const bodyStyle: CSSProperties = { ...paneBodyStyle, background: 'transparent' };

const navRowStyle: CSSProperties = {
  flex: '0 0 auto',
  boxSizing: 'border-box',
  height: BROWSER_NAV_H,
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  padding: '0 6px',
  background: color.barFill,
  borderBottom: `1px solid ${color.line}`,
  userSelect: 'none',
};

const navBtnStyle = (disabled: boolean): CSSProperties => ({
  flex: '0 0 auto',
  width: 22,
  height: 22,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
  border: 'none',
  borderRadius: 4,
  background: 'transparent',
  color: color.text,
  opacity: disabled ? 0.3 : 0.75,
  fontSize: 16,
  lineHeight: 1,
  cursor: disabled ? 'default' : 'pointer',
});

const addressStyle: CSSProperties = {
  flex: '1 1 auto',
  minWidth: 0,
  height: 22,
  padding: '0 8px',
  border: `1px solid ${color.line}`,
  borderRadius: 11,
  background: 'rgba(0, 0, 0, 0.25)',
  color: color.text,
  font: `12px ${font.mono}`,
  outline: 'none',
};

const spinnerStyle: CSSProperties = {
  flex: '0 0 auto',
  width: 12,
  height: 12,
  borderRadius: '50%',
  border: `2px solid ${color.line}`,
  borderTopColor: color.accent,
  animation: 'mosaic-spin 0.7s linear infinite',
};

/** The spinner keyframes, injected once per pane (identical tags are harmless). */
const SPIN_CSS = '@keyframes mosaic-spin { to { transform: rotate(360deg); } }';

/**
 * Memoized on `id` (its only, stable prop): CanvasView re-renders on every
 * camera/drag broadcast, but a browser body must not reconcile per frame — only
 * the outer node div's transform and the native overlay's bounds move.
 */
export const BrowserPane = memo(BrowserPaneView);
