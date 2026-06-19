import { type CSSProperties, useMemo } from 'react';
import { dispatchCanvas, useCanvasStore } from '../store';

/**
 * Per-monitor canvas picker (the design's selector). Reassigns this monitor to
 * another canvas live — the window re-renders the new canvas's world with no
 * restart. "+ new" moves this monitor onto a fresh, isolated canvas.
 */
export const CanvasPicker = ({ displayId }: { displayId: string }) => {
  const assignments = useCanvasStore((s) => s.scene.canvas.assignments);
  const cameras = useCanvasStore((s) => s.scene.canvas.cameras);
  const current = assignments[displayId];

  const canvasIds = useMemo(
    () => [...new Set<string>([...Object.keys(cameras), ...Object.values(assignments)])],
    [cameras, assignments],
  );

  const assign = (canvasId: string): void => dispatchCanvas({ type: 'assignMonitor', displayId, canvasId });

  const addCanvas = (): void => {
    let i = canvasIds.length + 1;
    let id = `canvas-${i}`;
    while (canvasIds.includes(id)) id = `canvas-${++i}`;
    assign(id);
  };

  return (
    <div style={styles.hud}>
      <span style={styles.label}>Canvas</span>
      {canvasIds.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => assign(id)}
          style={id === current ? { ...styles.pill, ...styles.pillActive } : styles.pill}
        >
          {id}
        </button>
      ))}
      <button type="button" onClick={addCanvas} style={{ ...styles.pill, ...styles.pillNew }} title="Move this monitor to a new canvas">
        + new
      </button>
    </div>
  );
};

const styles: Record<string, CSSProperties> = {
  hud: {
    position: 'absolute',
    top: 10,
    right: 10,
    zIndex: 10,
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: 6,
    borderRadius: 10,
    background: 'rgba(17, 20, 28, 0.82)',
    border: '1px solid rgba(255, 255, 255, 0.08)',
    backdropFilter: 'blur(8px)',
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  },
  label: {
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '0.04em',
    opacity: 0.55,
    padding: '0 4px',
    color: '#e6e9ef',
  },
  pill: {
    appearance: 'none',
    border: '1px solid rgba(255, 255, 255, 0.1)',
    borderRadius: 7,
    padding: '4px 10px',
    fontSize: 12,
    color: '#e6e9ef',
    background: 'transparent',
    cursor: 'pointer',
  },
  pillActive: {
    background: '#3b82f6',
    borderColor: '#3b82f6',
    color: '#fff',
  },
  pillNew: {
    opacity: 0.7,
  },
};
