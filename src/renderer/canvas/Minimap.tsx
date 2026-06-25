import { type CSSProperties, type MouseEvent as ReactMouseEvent, useMemo } from 'react';
import { canvasIds, minimapRects, viewForDisplay } from '@shared/canvas';
import { fitWorldRects, screenToWorldPoint, type WorldRect } from '@shared/geometry';
import { channelHue, color, microLabel } from '../styles/theme';
import { GLASS_CSS, glassPanel } from '../styles/glass';
import { dispatchCanvas, useCanvasStore } from '../store';

// The fixed map box (CSS px), bottom-right (F5-D2). A small frosted panel; glass
// stays on THIS one element only, never on the per-node markers (perf invariant).
const MAP_W = 180;
const MAP_H = 120;
const PAD = 6; // matches fitWorldRects' default inset
const MARKER_MIN = 3; // a marker is never smaller than this so a tiny/distant node stays visible

/**
 * The bottom-corner minimap (F5): an always-on overview of THIS window's canvas
 * — faint outlines for every monitor on the canvas, a tinted marker per node, and
 * a bright rect for the world region this window is currently looking at. Clicking
 * inside the box RECENTERS this window's viewport on the world point under the
 * click (via the shared camera, so every window of the canvas follows), unless the
 * workspace is locked.
 *
 * Placement mirrors the AppBar overlay contract: the container is
 * `pointerEvents:'none'` (click-through) and only the map box opts back in, so the
 * canvas underneath stays fully usable for pan / double-click-spawn / raise
 * everywhere the box doesn't cover (F5-AC7).
 *
 * Coordinate discipline (F5-D6): markers and outlines live in the PHYSICAL-px
 * world frame — outlines come from `groupByCanvas`'s `worldOffset` +
 * `bounds × scaleFactor` (via {@link minimapRects}), never `layoutMonitors`' DIP
 * scaling — so a node at world (x,y) and a monitor edge at the same world point
 * land at the SAME map px on any mixed-DPI rig. The static node/monitor rects are
 * memoized; only the 4-number viewport rect recomputes per pan/zoom frame, and a
 * single shared `fitWorldRects` scale projects all three so they never diverge.
 */
export const Minimap = ({ displayId }: { displayId: string }) => {
  const scene = useCanvasStore((s) => s.scene);
  const view = useMemo(() => viewForDisplay(scene, displayId), [scene, displayId]);

  // The static (per-frame-invariant) world rects: every monitor outline + every
  // node marker on this canvas. Memoized on the projection so the arrays aren't
  // rebuilt on every pan/zoom — only the cheap viewport rect + fit recompute then.
  const projection = useMemo(() => minimapRects(scene, displayId), [scene, displayId]);

  // The hue this canvas reads as everywhere (launch floor-plan, shell strip).
  const hue = useMemo(() => {
    if (!projection) return color.accent;
    return channelHue(canvasIds(scene.canvas).indexOf(projection.canvasId));
  }, [scene.canvas, projection]);

  // Unassigned display → render nothing (F5-AC8); no crash, no empty box.
  if (!view || !projection) return null;

  const { camera, physicalOffset, scaleFactor } = view;
  const { monitorRects, nodeRects } = projection;

  // The current-viewport rect (F5-D3): this window's visible world region, from
  // its live camera + physical offset + DPI scale + inner size. Mapping the two
  // screen corners through screenToWorldPoint gives the world rect this window
  // shows; it tracks live on every pan/zoom (the only per-frame recompute).
  const innerW = typeof window === 'undefined' ? MAP_W : window.innerWidth;
  const innerH = typeof window === 'undefined' ? MAP_H : window.innerHeight;
  const tl = screenToWorldPoint({ x: 0, y: 0 }, camera, physicalOffset, scaleFactor);
  const br = screenToWorldPoint({ x: innerW, y: innerH }, camera, physicalOffset, scaleFactor);
  const viewportRect: WorldRect = {
    id: '__viewport',
    x: Math.min(tl.x, br.x),
    y: Math.min(tl.y, br.y),
    width: Math.abs(br.x - tl.x),
    height: Math.abs(br.y - tl.y),
  };

  // One shared frame fitting content UNION viewport (F5-D4), so "you-are-here" is
  // always visible even when panned into empty space. One scale + one project
  // closure for all three rect kinds (F5-AC1); `unproject` is its inverse for the
  // click-to-recenter below, so the click maps back through the SAME frame.
  const { project, unproject } = fitWorldRects(
    [...monitorRects, ...nodeRects, viewportRect],
    { width: MAP_W, height: MAP_H },
    PAD,
  );

  const vp = project(viewportRect);

  // Click-to-recenter: map the click (box-local CSS px) back to a world point, then
  // solve the camera pan that lands it at THIS window's screen center, keeping zoom
  // (the inverse of screenToWorldPoint at the center pixel — same solve as
  // fitNodeCamera). Suppressed while locked, like every other viewport mutation.
  const recenter = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (scene.locked) return;
    const r = e.currentTarget.getBoundingClientRect();
    const world = unproject({ x: e.clientX - r.left, y: e.clientY - r.top });
    const { zoom } = camera;
    const panX = world.x - (innerW / 2 * scaleFactor + physicalOffset.x) / zoom;
    const panY = world.y - (innerH / 2 * scaleFactor + physicalOffset.y) / zoom;
    dispatchCanvas({ type: 'setCamera', canvasId: projection.canvasId, camera: { panX, panY, zoom } });
  };

  return (
    <div data-minimap-container style={styles.container} aria-hidden>
      <style>{GLASS_CSS}</style>
      <div data-minimap className="mosaic-glass" style={styles.box} onClick={recenter}>
        <span style={styles.label}>map</span>

        {/* Faint display-bounds outlines — one per monitor on this canvas. */}
        {monitorRects.map((m) => {
          const r = project(m);
          return (
            <div
              key={`mon-${m.id}`}
              style={{ ...styles.monitor, left: r.left, top: r.top, width: r.width, height: r.height }}
            />
          );
        })}

        {/* Terminal markers — one per node, tinted by this canvas's channel hue. */}
        {nodeRects.map((n) => {
          const r = project(n);
          return (
            <div
              key={`node-${n.id}`}
              data-minimap-node={n.id}
              style={{
                ...styles.marker,
                left: r.left,
                top: r.top,
                width: Math.max(MARKER_MIN, r.width),
                height: Math.max(MARKER_MIN, r.height),
                background: hue,
                boxShadow: `0 0 4px ${hue}aa`,
              }}
            />
          );
        })}

        {/* The bright current-viewport rectangle — what THIS window is looking at. */}
        <div
          data-minimap-viewport
          style={{
            ...styles.viewport,
            left: vp.left,
            top: vp.top,
            width: Math.max(2, vp.width),
            height: Math.max(2, vp.height),
            borderColor: color.text,
          }}
        />
      </div>
    </div>
  );
};

const styles: Record<string, CSSProperties> = {
  container: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    // Below the AppBar (zIndex 30) so the bar always wins; the bar is at the top
    // and the map at the bottom, so they never overlap anyway (F5-D2).
    zIndex: 20,
    padding: 10,
    // Click-through: only the box opts back in, so the canvas under the empty
    // padding (and everywhere outside the box) stays usable (F5-AC7).
    pointerEvents: 'none',
  },
  box: {
    position: 'relative',
    width: MAP_W,
    height: MAP_H,
    overflow: 'hidden',
    // Frosted glass matching the AppBar (F5-D2): the shared primitive supplies the
    // translucent barFill + backdrop blur + baked sheen + the 8px radius.
    ...glassPanel({ radius: 8 }),
    border: `1px solid ${color.line}`,
    // The box is the only interactive surface (the container is click-through):
    // opting back in lets the click-to-recenter handler fire while the empty
    // padding around it stays a drag-through pan surface (F5-AC7).
    pointerEvents: 'auto',
    cursor: 'pointer',
  },
  label: {
    ...microLabel, // already carries font.mono + uppercase tracking
    position: 'absolute',
    top: 5,
    left: 7,
    color: color.textDim,
    zIndex: 1,
    pointerEvents: 'none',
  },
  monitor: {
    position: 'absolute',
    border: `1px solid ${color.line}`,
    borderRadius: 2,
    background: 'rgba(255, 255, 255, 0.02)',
  },
  marker: {
    position: 'absolute',
    borderRadius: 2,
  },
  viewport: {
    position: 'absolute',
    border: '1.5px solid',
    borderRadius: 2,
    background: 'rgba(230, 233, 239, 0.08)',
    pointerEvents: 'none',
  },
};
