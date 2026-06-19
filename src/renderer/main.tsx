import { type CSSProperties, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { APP_NAME } from '@shared/constants';
import { CanvasView } from './canvas/CanvasView';
import { CanvasPicker } from './hud/CanvasPicker';
import { LaunchScreen } from './launch/LaunchScreen';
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

  const ready = useCanvasStore((s) => s.ready);
  const entered = useCanvasStore((s) => s.scene.entered);

  // Wait for the first scene so a returning user doesn't flash the launch screen.
  if (!ready) return <div style={styles.root} />;
  if (!entered) return <LaunchScreen displayId={displayId ?? ''} />;

  // Full-bleed canvas; the wordmark doubles as the way back to monitor setup.
  return (
    <div style={styles.root}>
      <CanvasView displayId={displayId ?? ''} />
      <button
        type="button"
        style={styles.brand}
        onClick={() => window.mosaic.canvas.setEntered(false)}
        title="Monitor setup"
      >
        {title}
      </button>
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
    top: 8,
    left: 10,
    zIndex: 10,
    appearance: 'none',
    border: 'none',
    background: 'transparent',
    fontFamily: 'inherit',
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '0.04em',
    color: '#e6e9ef',
    opacity: 0.5,
    cursor: 'pointer',
    padding: 4,
  },
};

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
