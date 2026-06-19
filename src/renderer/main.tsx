import { type CSSProperties, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { APP_NAME } from '@shared/constants';
import { CanvasView } from './canvas/CanvasView';
import { CanvasPicker } from './hud/CanvasPicker';
import { connectCanvasStore, useCanvasStore } from './store';

// Each window is pinned to one monitor; the main process passes that monitor's
// id as a URL param (?displayId=…) instead of a new IPC channel.
const displayId = new URLSearchParams(location.search).get('displayId');
const title = displayId ? `${APP_NAME} · ${displayId}` : APP_NAME;

const App = () => {
  useEffect(() => {
    const unsubscribe = connectCanvasStore();
    // Read-only E2E seam for the canvas mirror.
    window.__canvasState = () => useCanvasStore.getState().scene.canvas;
    return () => {
      unsubscribe();
      delete window.__canvasState;
    };
  }, []);

  // Full-bleed canvas (no titlebar chrome) so monitors of one canvas span
  // continuously across the bezel on every axis. The brand label and the canvas
  // picker float as overlays.
  return (
    <div style={styles.root}>
      <CanvasView displayId={displayId ?? ''} />
      <span style={styles.brand}>{title}</span>
      {displayId && <CanvasPicker displayId={displayId} />}
    </div>
  );
};

const styles: Record<string, CSSProperties> = {
  root: {
    position: 'relative',
    height: '100vh',
    overflow: 'hidden',
    background: '#0b0d12',
    color: '#e6e9ef',
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  },
  brand: {
    position: 'absolute',
    top: 10,
    left: 12,
    zIndex: 10,
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '0.04em',
    opacity: 0.5,
    pointerEvents: 'none',
  },
};

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
