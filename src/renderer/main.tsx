import { type CSSProperties, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { APP_NAME } from '@shared/constants';
import type { MosaicApi } from '@shared/types';

declare global {
  interface Window {
    mosaic: MosaicApi;
  }
}

const App = () => {
  const [status, setStatus] = useState('connecting…');

  useEffect(() => {
    window.mosaic
      .ping()
      .then((reply) => {
        // Verify step for T0.2: this line prints `pong` in the renderer console.
        console.log(`[Mosaic] IPC round-trip reply: ${reply}`);
        setStatus(`IPC round-trip: ${reply}`);
      })
      .catch((err: unknown) => {
        console.error('[Mosaic] IPC ping failed', err);
        setStatus('IPC round-trip: failed');
      });
  }, []);

  return (
    <div style={styles.root}>
      <div style={styles.dragbar} />
      <div style={styles.center}>
        <h1 style={styles.title}>{APP_NAME}</h1>
        <p style={styles.status}>{status}</p>
      </div>
    </div>
  );
};

const styles: Record<string, CSSProperties> = {
  root: {
    height: '100vh',
    margin: 0,
    background: 'radial-gradient(120% 120% at 50% 0%, #161a23 0%, #0b0d12 60%)',
    color: '#e6e9ef',
    fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
    display: 'flex',
    flexDirection: 'column',
  },
  dragbar: {
    height: 36,
    // Frameless: this strip lets the user drag the window.
    WebkitAppRegion: 'drag',
  } as CSSProperties,
  center: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  title: {
    fontSize: 64,
    fontWeight: 700,
    letterSpacing: '-0.03em',
    margin: 0,
  },
  status: {
    fontSize: 14,
    opacity: 0.6,
    margin: 0,
    fontVariantNumeric: 'tabular-nums',
  },
};

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
