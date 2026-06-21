import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DEFAULT_CAMERA, viewForDisplay, type CanvasNode, type DragState } from '@shared/canvas';
import { screenToWorldPoint, worldContainerTransform, type Point } from '@shared/geometry';
import { dispatchCanvas, useCanvasStore } from '../store';
import { useCamera } from './useCamera';
import { TerminalPane } from '../terminal/TerminalPane';

const NODE_W = 800;
const NODE_H = 480;
const HEADER_H = 26;

/**
 * The infinite-canvas view for one window. Renders the world container at the
 * shared camera plus this monitor's physical offset, so monitors on one canvas
 * show contiguous regions across the bezel (T3.5 spanning). Every node of the
 * canvas is rendered in every window; the first window to mount a node spawns
 * its PTY (idempotent by id) and output fans out to all windows. Drag a node's
 * header to move it (across the seam); double-click empty canvas to spawn a terminal.
 */
export const CanvasView = ({ displayId }: { displayId: string }) => {
  const scene = useCanvasStore((s) => s.scene);
  const containerRef = useRef<HTMLDivElement>(null);

  const view = useMemo(() => viewForDisplay(scene, displayId), [scene, displayId]);
  const canvasId = view?.canvasId;
  const camera = view?.camera ?? DEFAULT_CAMERA;
  const physicalOffset = view?.physicalOffset ?? { x: 0, y: 0 };
  const scaleFactor = view?.scaleFactor ?? 1;
  const nodes = view?.nodes ?? [];
  const locked = scene.locked;

  // F3 shift-pan: while a Shift-pan gesture owns the pointer the viewport cursor
  // reads `grabbing` (D5). Driven by useCamera through onShiftPanChange so it
  // survives the per-frame re-renders the pan's setCamera dispatches trigger;
  // cleared on every gesture end-path.
  const [shiftPanning, setShiftPanning] = useState(false);

  useCamera(containerRef, canvasId, camera, physicalOffset, scaleFactor, locked, {
    onShiftPanChange: setShiftPanning,
  });

  // Native (window-level) drag listeners read the live transform + this window's
  // nodes through a ref, so they never rebind or use a stale offset mid-drag.
  const stateRef = useRef({ camera, physicalOffset, scaleFactor, nodes });
  useEffect(() => {
    stateRef.current = { camera, physicalOffset, scaleFactor, nodes };
  });

  // Camera snapshot/restore on the lock transition (D1/D3), renderer-side so
  // `setLocked` stays a trivial bool flip. On false→true: snapshot the live
  // camera, then dispatch DEFAULT_CAMERA (snap to the "default desktop" origin).
  // On true→false: dispatch the snapshot to restore the exact pre-lock camera.
  // Both go through the existing `setCamera` action — one source of truth. The
  // snapshot is held in a ref (session-only, never persisted). `wasLocked` tracks
  // the prior value so this only fires on an actual transition, not every render.
  const preLockCamera = useRef<typeof camera | null>(null);
  const wasLocked = useRef(locked);
  useEffect(() => {
    if (locked === wasLocked.current) return;
    wasLocked.current = locked;
    if (!canvasId) return;
    if (locked) {
      preLockCamera.current = stateRef.current.camera;
      dispatchCanvas({ type: 'setCamera', canvasId, camera: DEFAULT_CAMERA });
    } else if (preLockCamera.current) {
      dispatchCanvas({ type: 'setCamera', canvasId, camera: preLockCamera.current });
      preLockCamera.current = null;
    }
  }, [locked, canvasId]);

  // A window-local client point → the world point on THIS monitor's canvas.
  // Stable (reads only refs) so the native drag listener can call the one copy of
  // this geometry-sensitive math instead of re-implementing it inline.
  const clientToWorld = useCallback((clientX: number, clientY: number): Point | null => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const { camera, physicalOffset, scaleFactor } = stateRef.current;
    return screenToWorldPoint({ x: clientX - rect.left, y: clientY - rect.top }, camera, physicalOffset, scaleFactor);
  }, []);

  const onDoubleClick = (e: ReactMouseEvent): void => {
    // Lock (D5): spawn is a viewport mutation — suppressed while locked.
    if (locked || e.target !== e.currentTarget || !canvasId) return;
    const world = clientToWorld(e.clientX, e.clientY);
    if (!world) return;
    const id = crypto.randomUUID();
    dispatchCanvas({
      type: 'addNode',
      node: { id, canvasId, x: world.x, y: world.y, width: NODE_W, height: NODE_H, ptyId: id },
    });
  };

  // Dragging a node is broadcast as scene.drag — a WORLD-space grab offset, hence
  // monitor-independent — so whichever window the cursor is physically over drives
  // the node. Pointer events can't cross BrowserWindows, so this hand-off is what
  // carries a node across the bezel onto the next monitor. Grabbing just sets the
  // drag (optimistically local, then reconciled by main's echo) so the owning
  // window starts driving on the next pointer move with no round-trip wait.
  const startDrag = (e: ReactPointerEvent, node: CanvasNode): void => {
    // Shift = pan the canvas, not drag the node (F3, precedence shift-pan > raise
    // > normal). Return BEFORE stopPropagation so a Shift-press on a header falls
    // through to useCamera's capture-phase container listener, which owns the pan.
    // A single, easily-vetoable guard — a higher-precedence lock stream wraps it.
    if (e.shiftKey) return;
    e.stopPropagation();
    // Lock (D5): node drag is a viewport mutation — suppressed while locked.
    if (locked) return;
    const world = clientToWorld(e.clientX, e.clientY);
    if (!world) return;
    const next: DragState = { nodeId: node.id, grabDX: world.x - node.x, grabDY: world.y - node.y };
    useCanvasStore.setState((s) => ({ scene: { ...s.scene, drag: next } }));
    window.mosaic.canvas.setDrag(next);
  };

  // Latest drag + whether its node is on THIS window's canvas, read by the native
  // listeners through refs so they never see a stale value mid-drag.
  const drag = scene.drag;
  const dragRef = useRef(drag);
  const drivingRef = useRef(false);
  const myDragNodeId = drag && nodes.some((n) => n.id === drag.nodeId) ? drag.nodeId : null;
  useEffect(() => {
    dragRef.current = drag;
    drivingRef.current = myDragNodeId !== null;
  });

  // While a drag whose node lives on this canvas is active, move it whenever the
  // cursor is over this window. EVERY end path routes through setDrag(null): a
  // normal release, the primary button coming up off-window (so a release in the
  // bezel gap can't wedge the node "grabbed"), a cancelled pointer, or lost focus.
  // The listeners are owned by the effect, so an unmount mid-drag can't leak them.
  useEffect(() => {
    if (!myDragNodeId) return;
    const end = (): void => window.mosaic.canvas.setDrag(null);
    const onMove = (ev: PointerEvent): void => {
      if ((ev.buttons & 1) === 0) {
        end(); // the button was released — possibly off this window (bezel gap)
        return;
      }
      const d = dragRef.current;
      if (!d) return;
      const w = clientToWorld(ev.clientX, ev.clientY);
      if (!w) return;
      dispatchCanvas({ type: 'moveNode', id: d.nodeId, x: w.x - d.grabDX, y: w.y - d.grabDY });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
    };
  }, [myDragNodeId, clientToWorld]);

  // If this window unmounts (wordmark → setup, reassignment, hotplug) while it's
  // driving a drag, end the drag so it can't be stranded "grabbed".
  useEffect(
    () => () => {
      if (drivingRef.current) window.mosaic.canvas.setDrag(null);
    },
    [],
  );

  const t = worldContainerTransform(camera, physicalOffset, scaleFactor);
  // Grid lives in the same physical→CSS space as the world: cell size and origin
  // are divided by scaleFactor so the grid is the same physical size on every
  // monitor and stays glued to the content across a DPI seam.
  const gridCell = (24 * camera.zoom) / scaleFactor;
  const viewport: CSSProperties = {
    position: 'relative',
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    background: '#0b0d12',
    backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.05) 1px, transparent 1px)',
    backgroundSize: `${gridCell}px ${gridCell}px`,
    backgroundPosition: `${(-camera.panX * camera.zoom - physicalOffset.x) / scaleFactor}px ${(-camera.panY * camera.zoom - physicalOffset.y) / scaleFactor}px`,
    // Static-desktop affordance: no grab cursor while locked (D5/UX 6). A Shift-pan
    // in progress reads `grabbing` for the gesture's duration (F3 D5).
    cursor: locked ? 'default' : shiftPanning ? 'grabbing' : 'grab',
  };

  // Read-only seam for the DPI-alignment e2e: this window's resolved view + size,
  // so the test can convert any rendered element's CSS rect into the shared
  // physical "desk" frame and assert cross-monitor continuity. Set once and read
  // live values through stateRef, so it doesn't re-allocate on every pan/zoom
  // frame; cleaned up on unmount so it can't outlive the window.
  useEffect(() => {
    const w = window as unknown as { __diag?: () => unknown };
    w.__diag = () => {
      const { scaleFactor, physicalOffset, camera } = stateRef.current;
      return { scaleFactor, physicalOffset, camera, innerWidth: window.innerWidth, innerHeight: window.innerHeight };
    };
    return () => {
      delete w.__diag;
    };
  }, []);

  return (
    <div ref={containerRef} style={viewport} onDoubleClick={onDoubleClick}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          transformOrigin: '0 0',
          transform: `translate(${t.translateX}px, ${t.translateY}px) scale(${t.scale})`,
        }}
      >
        {nodes.map((n) => (
          <div key={n.id} data-node-id={n.id} style={{ ...nodeStyle, left: n.x, top: n.y, width: n.width, height: n.height }}>
            <div style={headerStyle} onPointerDown={(e) => startDrag(e, n)}>
              <span style={headerLabel}>{n.id.slice(0, 8)}</span>
            </div>
            <div style={{ position: 'absolute', top: HEADER_H, left: 0, right: 0, bottom: 0 }}>
              <TerminalPane id={n.id} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const nodeStyle: CSSProperties = {
  position: 'absolute',
  borderRadius: 8,
  overflow: 'hidden',
  background: '#0b0d12',
  boxShadow: '0 8px 30px rgba(0, 0, 0, 0.5)',
  border: '1px solid rgba(255, 255, 255, 0.08)',
};

const headerStyle: CSSProperties = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  height: HEADER_H,
  display: 'flex',
  alignItems: 'center',
  padding: '0 10px',
  background: '#11141c',
  cursor: 'grab',
  userSelect: 'none',
};

const headerLabel: CSSProperties = {
  fontSize: 11,
  fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  color: '#e6e9ef',
  opacity: 0.65,
};
