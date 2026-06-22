import type { CSSProperties } from 'react';
import { APP_NAME } from '@shared/constants';
import { color, font } from '../styles/theme';
import { glassPanel } from '../styles/glass';

/**
 * The shell's identity block: a tiled "mosaic" mark + the wordmark. It doubles
 * as the way back to monitor setup (the launch/control screen), preserving the
 * affordance the old free-floating wordmark carried — clicking it broadcasts
 * `setEntered(false)`, which returns every window to setup at once.
 *
 * Rendered only inside {@link AppBar}, which owns the `.mosaic-brand` hover /
 * focus-visible / reduced-motion rules (shared with the canvas-picker chips).
 */
export const TitleBar = () => (
  <button
    type="button"
    className="mosaic-brand"
    style={styles.brand}
    onClick={() => window.mosaic.canvas.setEntered(false)}
    title="Back to monitor setup"
    aria-label={`${APP_NAME} — back to monitor setup`}
  >
    <span aria-hidden style={styles.glyph}>
      <span style={{ ...styles.tile, background: color.accent }} />
      <span style={styles.tile} />
      <span style={styles.tile} />
      <span style={{ ...styles.tile, background: color.textDim }} />
    </span>
    <span style={styles.word}>{APP_NAME}</span>
  </button>
);

const styles: Record<string, CSSProperties> = {
  brand: {
    appearance: 'none',
    border: 'none',
    // A glass capsule (F1): translucent frosted fill + a top specular hairline.
    // The existing `.mosaic-brand:hover` background tint (AppBar CSS) still wins
    // on hover, and there is no glass elasticity (D5).
    ...glassPanel({ radius: 7 }),
    display: 'flex',
    alignItems: 'center',
    gap: 9,
    padding: '4px 7px',
    margin: 0,
    cursor: 'pointer',
    color: color.text,
    pointerEvents: 'auto', // opt back in: AppBar's bar fill is click-through
  },
  glyph: {
    display: 'grid',
    gridTemplateColumns: '7px 7px',
    gridTemplateRows: '7px 7px',
    gap: 2,
  },
  tile: {
    width: 7,
    height: 7,
    borderRadius: 1.5,
    background: 'rgba(255, 255, 255, 0.22)',
  },
  word: {
    fontFamily: font.sans,
    fontSize: 13,
    fontWeight: 600,
    letterSpacing: '-0.01em',
  },
};
