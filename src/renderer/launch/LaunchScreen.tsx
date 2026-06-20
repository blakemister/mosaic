import { type CSSProperties, useMemo, useState } from 'react';
import { layoutMonitors } from '@shared/geometry';
import { canvasIds as canvasIdsOf, nextCanvasId } from '@shared/canvas';
import { APP_NAME } from '@shared/constants';
import { dispatchCanvas, useCanvasStore } from '../store';
import { channelHue, color, font } from '../styles/theme';

const MAP_W = 760;
const MAP_H = 380;

/**
 * The launch / control screen: a floor-plan of the user's real monitors at their
 * true relative positions, color-patched to canvases. Click a monitor to select
 * it, assign it a canvas, then enter the workspace (transitions every window).
 */
export const LaunchScreen = ({ displayId }: { displayId: string }) => {
  const scene = useCanvasStore((s) => s.scene);
  const { displays } = scene;
  const { assignments } = scene.canvas;

  const canvasIds = useMemo(() => canvasIdsOf(scene.canvas), [scene.canvas]);
  const hueOf = (canvasId: string | undefined): string => channelHue(canvasId ? canvasIds.indexOf(canvasId) : -1);

  const [selected, setSelected] = useState(displayId);
  const rects = useMemo(
    () => layoutMonitors(displays.map((d) => ({ id: d.id, bounds: d.bounds })), { width: MAP_W, height: MAP_H }, 40),
    [displays],
  );

  const assign = (canvasId: string): void => dispatchCanvas({ type: 'assignMonitor', displayId: selected, canvasId });
  const addCanvas = (): void => assign(nextCanvasId(canvasIds));

  const selectedCanvas = assignments[selected];

  return (
    <div style={styles.root}>
      <style>{CSS}</style>
      <div className="mosaic-col" style={styles.col}>
        <div style={styles.eyebrow}>multi-monitor workspace</div>
        <h1 style={styles.brand}>{APP_NAME}</h1>
        <p style={styles.lede}>
          Patch each monitor to a canvas. Monitors on one canvas span as a single continuous surface.
        </p>

        <div style={styles.stage}>
          {rects.map((r) => {
            const d = displays.find((x) => x.id === r.id);
            if (!d) return null;
            const canvasId = assignments[r.id];
            const hue = hueOf(canvasId);
            const isThis = r.id === displayId;
            const isSelected = r.id === selected;
            return (
              <button
                key={r.id}
                type="button"
                className="mosaic-monitor"
                aria-pressed={isSelected}
                onClick={() => setSelected(r.id)}
                style={{
                  ...styles.monitor,
                  left: r.left,
                  top: r.top,
                  width: r.width,
                  height: r.height,
                  borderColor: isSelected ? hue : 'rgba(255,255,255,0.14)',
                  boxShadow: isSelected ? `inset 0 0 0 1px ${hue}, 0 12px 44px ${hue}30` : 'none',
                  background: `linear-gradient(180deg, ${hue}22, ${hue}08)`,
                }}
              >
                <span style={styles.monRes}>
                  {d.bounds.width}×{d.bounds.height}
                </span>
                <span style={{ ...styles.monCanvas, color: hue }}>● {canvasId ?? 'unassigned'}</span>
                {isThis && <span style={styles.here}>you are here</span>}
              </button>
            );
          })}
        </div>

        <div style={styles.assignRow}>
          <span style={styles.assignLabel}>{selected === displayId ? 'THIS MONITOR' : `MONITOR ${selected.slice(0, 6)}`} →</span>
          {canvasIds.map((id) => {
            const active = id === selectedCanvas;
            const hue = hueOf(id);
            return (
              <button
                key={id}
                type="button"
                className="mosaic-pill"
                aria-pressed={active}
                onClick={() => assign(id)}
                style={active ? { ...styles.pill, background: hue, borderColor: hue, color: color.bg } : styles.pill}
              >
                {id}
              </button>
            );
          })}
          <button type="button" className="mosaic-pill" onClick={addCanvas} style={{ ...styles.pill, opacity: 0.7 }}>
            + new canvas
          </button>
        </div>

        <button type="button" className="mosaic-enter" style={styles.enter} onClick={() => window.mosaic.canvas.setEntered(true)}>
          Enter the workspace →
        </button>
      </div>
    </div>
  );
};

const CSS = `
@keyframes mosaicRise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
.mosaic-col { animation: mosaicRise .5s cubic-bezier(.2,.7,.2,1) both; }
.mosaic-monitor { transition: transform .15s ease, box-shadow .15s ease, border-color .15s ease, background .15s ease; }
.mosaic-monitor:hover { transform: translateY(-2px); }
.mosaic-pill { transition: background .12s ease, border-color .12s ease, color .12s ease; }
.mosaic-pill:hover { border-color: rgba(255,255,255,.4); }
.mosaic-enter { transition: background .15s ease, transform .08s ease, box-shadow .15s ease; }
.mosaic-enter:hover { background: #2563eb; box-shadow: 0 10px 36px rgba(37,99,235,.45); }
.mosaic-enter:active { transform: translateY(1px); }
button:focus-visible { outline: 2px solid ${color.accent}; outline-offset: 3px; }
@media (prefers-reduced-motion: reduce) { .mosaic-col, .mosaic-monitor, .mosaic-enter { animation: none; transition: none; } }
`;

const styles: Record<string, CSSProperties> = {
  root: {
    height: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: `radial-gradient(130% 130% at 50% -10%, #161a23 0%, ${color.bg} 55%)`,
    color: color.text,
    fontFamily: font.mono,
  },
  col: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: 24 },
  eyebrow: { fontSize: 11, letterSpacing: '0.32em', textTransform: 'uppercase', opacity: 0.45 },
  brand: { fontFamily: font.sans, fontSize: 56, fontWeight: 700, letterSpacing: '-0.04em', margin: 0, lineHeight: 1 },
  lede: { fontSize: 12.5, opacity: 0.55, margin: '0 0 6px', maxWidth: 560, textAlign: 'center', lineHeight: 1.5 },
  stage: {
    position: 'relative',
    width: MAP_W,
    height: MAP_H,
    borderRadius: 16,
    border: '1px solid rgba(255,255,255,0.07)',
    background: '#0c0e14',
    backgroundImage: 'radial-gradient(rgba(255,255,255,0.05) 1px, transparent 1px)',
    backgroundSize: '22px 22px',
    overflow: 'hidden',
  },
  monitor: {
    position: 'absolute',
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    alignItems: 'flex-start',
    padding: '8px 10px',
    borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.14)',
    color: color.text,
    cursor: 'pointer',
    overflow: 'hidden',
    fontFamily: font.mono,
  },
  monRes: { fontSize: 10, opacity: 0.5, letterSpacing: '0.02em' },
  monCanvas: { fontSize: 11, fontWeight: 600 },
  here: { marginTop: 'auto', fontSize: 9, letterSpacing: '0.14em', textTransform: 'uppercase', opacity: 0.7 },
  assignRow: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center', maxWidth: MAP_W },
  assignLabel: { fontSize: 11, letterSpacing: '0.1em', opacity: 0.5, marginRight: 2 },
  pill: {
    appearance: 'none',
    border: '1px solid rgba(255,255,255,0.14)',
    borderRadius: 8,
    padding: '6px 12px',
    fontSize: 12,
    fontFamily: font.mono,
    color: color.text,
    background: 'transparent',
    cursor: 'pointer',
  },
  enter: {
    marginTop: 10,
    appearance: 'none',
    border: 'none',
    borderRadius: 10,
    padding: '12px 22px',
    fontSize: 14,
    fontWeight: 600,
    fontFamily: font.sans,
    color: '#fff',
    background: color.accent,
    cursor: 'pointer',
  },
};
