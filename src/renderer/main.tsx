import { type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { APP_NAME } from '@shared/constants';
import { TerminalPane } from './terminal/TerminalPane';

const App = () => (
  <div style={styles.root}>
    <header style={styles.titlebar}>
      <span style={styles.brand}>{APP_NAME}</span>
      <button
        type="button"
        style={styles.close}
        onClick={() => window.close()}
        title="Close window"
      >
        ✕
      </button>
    </header>
    <main style={styles.body}>
      <TerminalPane />
    </main>
  </div>
);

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
    height: 34,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 6px 0 12px',
    background: '#11141c',
    // Frameless: drag the window by this bar; the close button opts out below.
    WebkitAppRegion: 'drag',
  } as CSSProperties,
  brand: {
    fontSize: 12,
    fontWeight: 600,
    letterSpacing: '0.04em',
    opacity: 0.7,
  },
  close: {
    WebkitAppRegion: 'no-drag',
    width: 28,
    height: 24,
    border: 'none',
    borderRadius: 6,
    background: 'transparent',
    color: '#e6e9ef',
    fontSize: 12,
    cursor: 'pointer',
  } as CSSProperties,
  body: {
    flex: 1,
    minHeight: 0,
    padding: 8,
  },
};

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
