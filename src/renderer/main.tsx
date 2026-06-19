import { type CSSProperties, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { APP_NAME } from '@shared/constants';
import { CanvasView } from './canvas/CanvasView';
import { CanvasPicker } from './hud/CanvasPicker';
import { connectCanvasStore, useCanvasStore } from './store';

// Each window is pinned to one monitor; the main process passes that monitor's
// id as a URL param (?displayId=…) instead of a new IPC channel. Read it once at
// load so this renderer knows which display it belongs to.
const displayId = new URLSearchParams(location.search).get('displayId');
const title = displayId ? `${APP_NAME} · ${displayId}` : APP_NAME;

// Windows are pinned per monitor by the WindowManager, so the title bar is a
// static label: no drag (it would un-pin the window) and no close button (it
// would orphan a monitor). Quit via the dev terminal or Alt+F4.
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

  return (
    <div style={styles.root}>
      <header style={styles.titlebar}>
        <span style={styles.brand}>{title}</span>
      </header>
      <main style={styles.body}>
        <CanvasView displayId={displayId ?? ''} />
        {displayId && <CanvasPicker displayId={displayId} />}
      </main>
    </div>
  );
};

const styles: Record<string, CSSProperties> = {
  root: {
    height: '100vh',
    display: 'flex',
    flexDirection: 'column',
    background: '#0b0d12',
    color: '#e6e9ef',
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  },
  titlebar: {
    height: 28,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    padding: '0 12px',
    background: '#11141c',
  },
  brand: {
    fontSize: 12,
    fontWeight: 600,
    letterSpacing: '0.04em',
    opacity: 0.7,
  },
  body: {
    flex: 1,
    minHeight: 0,
    position: 'relative',
  },
};

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
