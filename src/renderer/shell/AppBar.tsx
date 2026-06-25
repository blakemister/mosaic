import { type CSSProperties, useMemo } from 'react';
import { canvasIds, monitorStrip, nextCanvasId } from '@shared/canvas';
import { dispatchCanvas, useCanvasStore } from '../store';
import { BAR_H, channelHue, color, font, microLabel } from '../styles/theme';
import { GLASS_CSS, glassPanel } from '../styles/glass';
import { TitleBar } from './TitleBar';

/**
 * The shell instrument bar: a slim, fixed header that OVERLAYS the full-bleed
 * canvas. It is never inset INTO the canvas — an inset would be a different
 * physical size on each monitor and break cross-DPI seam alignment (lessons #3),
 * so the world container keeps its true (0,0) corner and the bar simply floats
 * above it.
 *
 * The bar fill is pointer-transparent (pointerEvents:'none'); only its control
 * clusters opt back in (pointerEvents:'auto'). So the canvas underneath stays
 * fully usable through the bar's empty space — pan, double-click-to-spawn, and
 * dragging a node header that the bar visually overlaps (which happens to a
 * top-of-world node on a high-DPI monitor, where CSS y = world_y ÷ scaleFactor).
 * It is also a sibling of the canvas viewport, so events on its controls never
 * reach the pan/zoom listeners bound to that viewport element.
 *
 * It carries this window's identity (the wordmark → setup), a LIVE monitor strip
 * whose length is the monitor count (so it grows/shrinks on hotplug), and the
 * canvas picker that patches THIS monitor to a channel without a restart.
 */
export const AppBar = ({ displayId }: { displayId: string }) => {
  const scene = useCanvasStore((s) => s.scene);
  const locked = useCanvasStore((s) => s.scene.locked);
  const slots = useMemo(() => monitorStrip(scene, displayId), [scene, displayId]);
  const order = useMemo(() => canvasIds(scene.canvas), [scene.canvas]);

  const current = scene.canvas.assignments[displayId];
  const index = slots.findIndex((s) => s.isCurrent);
  const monitorNo = index < 0 ? '–' : index + 1;
  const count = slots.length;

  const assign = (canvasId: string): void => dispatchCanvas({ type: 'assignMonitor', displayId, canvasId });
  const addCanvas = (): void => assign(nextCanvasId(order));
  // Remove a whole canvas: its monitors fall back to the first OTHER canvas and its
  // nodes (+ their PTYs/views) are torn down (main). Only offered when >1 canvas
  // exists, so a monitor always has somewhere to go.
  const canRemoveCanvas = order.length > 1;
  const removeCanvas = (id: string): void => {
    const reassignTo = order.find((c) => c !== id);
    if (reassignTo) dispatchCanvas({ type: 'removeCanvas', canvasId: id, reassignTo });
  };

  const lockLabel = locked ? 'Unlock — return to the infinite canvas' : 'Lock the view to a fixed default desktop';

  return (
    <header className="mosaic-glass" style={styles.bar}>
      <style>{CSS}</style>

      <TitleBar />
      <span style={styles.divider} aria-hidden />

      {/* Signature: the live monitor patch-strip — one tile per physical display
          in arrangement order, tinted by the channel it's patched to, THIS
          window's tile lit. Decorative (aria-hidden): the count/position it shows
          is voiced once by the role=status readout beside it. */}
      <div style={styles.strip} aria-hidden>
        {slots.map((slot) => {
          const hue = channelHue(slot.channelIndex);
          return (
            <span
              key={slot.id}
              title={slot.canvasId ? `monitor · ${slot.canvasId}` : 'monitor · unassigned'}
              style={{
                ...styles.pip,
                borderColor: hue,
                background: slot.isCurrent ? hue : 'transparent',
                opacity: slot.isCurrent ? 1 : 0.45,
                boxShadow: slot.isCurrent ? `0 0 8px ${hue}88` : 'none',
              }}
            />
          );
        })}
      </div>

      {/* The live monitor-count indicator. role=status so a hotplug that changes
          the count is announced politely (the strip's graphic can't be). */}
      <span style={styles.readout} role="status">
        <span style={{ ...microLabel, color: color.textDim }}>monitor</span>
        <span style={styles.readoutValue}>
          {monitorNo}
          <span style={styles.readoutTotal}>&thinsp;/&thinsp;{count}</span>
        </span>
      </span>

      <span style={styles.spacer} />

      {/* Folded-in canvas picker: patch THIS monitor to a channel, live. */}
      <span style={{ ...microLabel, color: color.textDim }}>canvas</span>
      <div style={styles.pills}>
        {order.map((id) => {
          const active = id === current;
          const hue = channelHue(order.indexOf(id));
          return (
            <span key={id} style={styles.canvasGroup}>
              <button
                type="button"
                className="mosaic-chip"
                onClick={() => assign(id)}
                aria-pressed={active}
                style={{
                  ...styles.chip,
                  ...(active
                    ? { background: hue, borderColor: hue, color: color.bg, fontWeight: 600 }
                    : { borderColor: `${hue}55`, color: color.text }),
                }}
              >
                {!active && <span aria-hidden style={{ ...styles.chipDot, background: hue }} />}
                {id}
              </button>
              {canRemoveCanvas && (
                <button
                  type="button"
                  className="mosaic-chip-x"
                  aria-label={`Remove canvas ${id}`}
                  title={`Remove canvas ${id} (its monitors move to another canvas; its nodes close)`}
                  onClick={() => removeCanvas(id)}
                  style={styles.canvasX}
                >
                  ✕
                </button>
              )}
            </span>
          );
        })}
        <button
          type="button"
          className="mosaic-chip"
          onClick={addCanvas}
          style={{ ...styles.chip, ...styles.chipNew }}
          title="Move this monitor to a new canvas"
        >
          + new
        </button>
      </div>

      {/* View lock (F6): freeze the workspace at the default desktop. Global —
          one flip locks/unlocks every monitor's window together. A lone button
          (not a cluster) so it opts back into pointer events itself. */}
      <button
        type="button"
        className="mosaic-chip"
        aria-pressed={locked}
        aria-label={lockLabel}
        title={lockLabel}
        onClick={() => window.mosaic.canvas.setLocked(!locked)}
        style={{
          ...styles.chip,
          pointerEvents: 'auto',
          ...(locked
            ? { background: color.accent, borderColor: color.accent, color: color.bg, fontWeight: 600 }
            : { borderColor: color.line, color: color.text }),
        }}
      >
        <span aria-hidden style={styles.lockGlyph}>
          {locked ? '\u{1F512}' : '\u{1F513}'}
        </span>
        <span style={{ ...microLabel, color: 'inherit' }}>lock</span>
      </button>
    </header>
  );
};

const CSS = `
.mosaic-brand, .mosaic-chip { transition: background .12s ease, border-color .12s ease, color .12s ease, opacity .12s ease; }
.mosaic-brand:hover { background: rgba(255, 255, 255, 0.06); }
.mosaic-chip:hover { border-color: rgba(255, 255, 255, 0.42); }
.mosaic-chip-x { transition: color .12s ease, opacity .12s ease; }
.mosaic-chip-x:hover { color: ${color.text}; opacity: 1; }
.mosaic-brand:focus-visible, .mosaic-chip:focus-visible, .mosaic-chip-x:focus-visible { outline: 2px solid ${color.accent}; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .mosaic-brand, .mosaic-chip { transition: none; } }
${GLASS_CSS}`;

const styles: Record<string, CSSProperties> = {
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: BAR_H,
    zIndex: 30,
    // The fill is click-through; only the control clusters below opt back in, so
    // the canvas (pan / spawn / node-drag) stays usable beneath the bar.
    pointerEvents: 'none',
    display: 'flex',
    alignItems: 'center',
    gap: 11,
    padding: '0 10px 0 8px',
    margin: 0,
    boxSizing: 'border-box',
    // Liquid glass (F1): translucent fill + backdrop blur/saturate + a baked
    // sheen + a top specular hairline, all from the `glass` tokens. The fill +
    // blur formerly inline here now come from the primitive.
    ...glassPanel(),
    borderBottom: `1px solid ${color.line}`,
    fontFamily: font.mono,
    color: color.text,
    userSelect: 'none',
  },
  divider: {
    width: 1,
    height: 16,
    background: color.line,
  },
  strip: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    pointerEvents: 'auto', // keep per-pip tooltips hoverable
  },
  pip: {
    // A small glass capsule (F1): the blur/sheen reads behind a transparent
    // (inactive) pip; the per-channel hue fill (set in JSX) wins for the active
    // one. The pip's own border/radius below override the primitive's top hairline
    // so the existing outline affordance is preserved.
    ...glassPanel(),
    width: 20,
    height: 12,
    borderRadius: 2.5,
    border: '1px solid',
    boxSizing: 'border-box',
  },
  readout: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 6,
  },
  readoutValue: {
    fontFamily: font.mono,
    fontSize: 12.5,
    fontWeight: 600,
    color: color.text,
    fontVariantNumeric: 'tabular-nums',
  },
  readoutTotal: {
    color: color.textDim,
    fontWeight: 400,
  },
  spacer: { flex: 1 },
  pills: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    pointerEvents: 'auto', // the interactive canvas picker
  },
  chip: {
    appearance: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    // A glass capsule (F1): an inactive chip reads as faint frosted glass; the
    // active branch (JSX) fills it with the channel hue, keeping the filled vs
    // outlined affordance. `border`/`borderRadius` below override the glass top
    // hairline so the existing 1px outline is preserved.
    ...glassPanel(),
    border: '1px solid',
    borderRadius: 7,
    padding: '4px 10px',
    fontSize: 11.5,
    fontFamily: font.mono,
    cursor: 'pointer',
    lineHeight: 1,
  },
  chipDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
  },
  chipNew: {
    borderStyle: 'dashed',
    borderColor: color.line,
    color: color.textDim,
  },
  canvasGroup: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 1,
  },
  canvasX: {
    appearance: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 16,
    height: 16,
    padding: 0,
    border: 'none',
    borderRadius: 4,
    background: 'transparent',
    color: color.textDim,
    fontSize: 9,
    lineHeight: 1,
    cursor: 'pointer',
    opacity: 0.55,
  },
  lockGlyph: {
    fontSize: 11,
    lineHeight: 1,
  },
};
