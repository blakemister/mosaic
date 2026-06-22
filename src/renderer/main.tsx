import { type CSSProperties, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
// Inter, vendored offline (no Google Fonts network call — CSP-safe for the
// sandboxed renderer). Three weights match font.sans usage (400/600/700).
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import { CanvasView } from './canvas/CanvasView';
import { Minimap } from './canvas/Minimap';
import { AppBar } from './shell/AppBar';
import { LaunchScreen } from './launch/LaunchScreen';
import { color, font } from './styles/theme';
import { connectCanvasStore, useCanvasStore } from './store';

// Each window is pinned to one monitor; the main process passes that monitor's
// id as a URL param (?displayId=…) instead of a new IPC channel.
const displayId = new URLSearchParams(location.search).get('displayId');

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

  // Full-bleed canvas with the shell bar OVERLAID on top (a sibling of the
  // viewport, never inset into it — an inset would break cross-DPI alignment).
  // The bar carries the wordmark (back to setup), the live monitor strip, and
  // the per-monitor canvas picker.
  return (
    <div style={styles.root}>
      <CanvasView displayId={displayId ?? ''} />
      <AppBar displayId={displayId ?? ''} />
      <Minimap displayId={displayId ?? ''} />
    </div>
  );
};

const styles: Record<string, CSSProperties> = {
  root: {
    position: 'relative',
    height: '100vh',
    overflow: 'hidden',
    background: color.bg,
    color: color.text,
    fontFamily: font.sans,
  },
};

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
