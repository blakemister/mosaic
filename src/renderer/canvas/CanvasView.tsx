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
import {
  canvasIds,
  DEFAULT_CAMERA,
  DEFAULT_NODE_H as NODE_H,
  DEFAULT_NODE_W as NODE_W,
  BROWSER_NAV_H,
  HEADER_H,
  viewForDisplay,
  type CanvasNode,
  type DragState,
  type NodeKind,
} from '@shared/canvas';
import {
  clampMenuAnchor,
  fitNodeCamera,
  screenToWorldPoint,
  worldContainerTransform,
  type Camera,
  type Point,
} from '@shared/geometry';
import { overlayBounds, overlayContentZoom } from '@shared/node-overlay';
import type { DipRect } from '@shared/ipc-guards';
import { shouldRaiseOnPointerDown } from '@shared/interaction';
import { BAR_H, channelHue, color } from '../styles/theme';
import { dispatchCanvas, useCanvasStore } from '../store';
import { AddMenu, MENU_H, MENU_W } from './AddMenu';
import { useCamera } from './useCamera';
import { useCameraAnimation } from './useCameraAnimation';
import { NODE_BODIES } from './node-registry';

// F7 add-menu: the edge gutter the screen-space picker keeps from the viewport.
const MENU_GUTTER = 8;

/**
 * The open "Add to canvas" menu's state (F7) — window-local React state, NEVER in
 * `Scene` (it must not broadcast a menu to every window). `screenX/screenY` is the
 * clamped viewport-CSS-px anchor; `world` is the SPAWN point FROZEN at the
 * double-click moment (F7-D3) — a DPI-aware world point, so it is not recomputed
 * (the camera may pan between open and pick).
 */
type MenuState = { screenX: number; screenY: number; world: Point };
// Focal-zoom clamp + framing (F2). Mirrors useCamera's MIN/MAX_ZOOM; the margin
// leaves a small breathing gutter so the framed node isn't edge-to-edge.
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const FIT_MARGIN = 0.08;
const GRID_CELL = 24;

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
  // The world container (the transformed child holding every node). F2 writes its
  // `transform` directly each animation frame so the focal zoom runs locally with
  // no per-frame setCamera / React re-render (D4).
  const worldRef = useRef<HTMLDivElement>(null);

  const view = useMemo(() => viewForDisplay(scene, displayId), [scene, displayId]);
  const canvasId = view?.canvasId;
  const camera = view?.camera ?? DEFAULT_CAMERA;
  // physicalOffset/nodes are memo'd on `view` so their fallback (`{0,0}` / `[]`)
  // keeps a stable reference across renders that don't change the resolved view —
  // otherwise the overlay-push effect (SITE 1) would re-fire on every render.
  const physicalOffset = useMemo(() => view?.physicalOffset ?? { x: 0, y: 0 }, [view]);
  const scaleFactor = view?.scaleFactor ?? 1;
  const nodes = useMemo(() => view?.nodes ?? [], [view]);
  const locked = scene.locked;

  // F3 shift-pan: while a Shift-pan gesture owns the pointer the viewport cursor
  // reads `grabbing` (D5). Driven by useCamera through onShiftPanChange so it
  // survives the per-frame re-renders the pan's setCamera dispatches trigger;
  // cleared on every gesture end-path.
  const [shiftPanning, setShiftPanning] = useState(false);

  // F7 add-menu: the open "Add to canvas" picker, or null. Window-local (never in
  // Scene — F7-D9). One nullable slot IS the single-instance guarantee: a second
  // double-click just replaces it; dismissing sets null.
  const [menu, setMenu] = useState<MenuState | null>(null);
  // A stable closer so useCamera's dismiss callback (and the Escape effect) keep a
  // single identity and don't rebind the capture-phase listener on every render.
  const closeMenu = useCallback(() => setMenu(null), []);

  // The hue this canvas reads as everywhere (the icon glyph in the menu) — the
  // canvas's channel index → its color, falling back to accent when unresolved.
  const channelHueValue = useMemo(
    () => (canvasId ? channelHue(canvasIds(scene.canvas).indexOf(canvasId)) : color.accent),
    [scene.canvas, canvasId],
  );

  // Native (window-level) drag listeners + the F2 focal-zoom callbacks read the
  // live view through a ref, so they never rebind or use a stale offset mid-drag.
  const stateRef = useRef({ canvasId, camera, physicalOffset, scaleFactor, nodes });
  useEffect(() => {
    stateRef.current = { canvasId, camera, physicalOffset, scaleFactor, nodes };
  });

  // The last main-computed overlay rect per browser node — the read-only seam the
  // DPI-alignment e2e asserts (the MAIN-applied rect, not the placeholder's
  // boundingBox). Keyed to node id; entries for nodes that are no longer browser
  // are reaped each push so a removed/retyped node can't leave a stale rect.
  const overlayBoundsRef = useRef<Record<string, DipRect>>({});

  // The browser overlay push — the renderer is the SOLE evaluator (main is a dumb
  // applier that owns no transform math, so it cannot drift). ONE helper funnels
  // BOTH camera-write sites (the steady-state React render and the focal-zoom rAF
  // tween), so there is no second push site to forget. Reads the live view through
  // stateRef so the tween (which doesn't re-render) always pushes against the
  // current offset/scaleFactor; the camera is passed in so each site pushes the
  // SAME camera it just wrote to the DOM (or the overlay lags the whole tween).
  const pushOverlayBounds = useCallback(
    (c: Camera): void => {
      const { nodes, physicalOffset, scaleFactor } = stateRef.current;
      const browserNodes = nodes.filter((n) => n.kind === 'browser');
      // Cheap exit for the common no-browser case so the per-frame rAF tween (SITE 2)
      // doesn't run the prologue (2× screenToWorldPoint + iterate) for nothing.
      if (browserNodes.length === 0 && Object.keys(overlayBoundsRef.current).length === 0) return;

      // A browser node's native overlay is a SINGLE WebContentsView with one parent
      // window. Every monitor of a shared canvas has the node in `nodes` (canvas-scoped,
      // not viewport-scoped), so it must be driven by exactly ONE window or all of them
      // re-parent it every frame and it thrashes. The owner is the window containing the
      // node's CENTER: a node fully on one monitor ⇒ that monitor owns it; a seam-
      // straddler ⇒ whichever side holds its center (the other shows the placeholder).
      const tl = screenToWorldPoint({ x: 0, y: 0 }, c, physicalOffset, scaleFactor);
      const br = screenToWorldPoint({ x: window.innerWidth, y: window.innerHeight }, c, physicalOffset, scaleFactor);
      const live = new Set<string>();
      for (const n of browserNodes) {
        live.add(n.id); // track ALL browser ids so the reap only drops removed/retyped nodes
        const cx = n.x + n.width / 2;
        const cy = n.y + n.height / 2;
        if (cx < tl.x || cx >= br.x || cy < tl.y || cy >= br.y) continue; // this window doesn't own the node's center
        // Inset the native overlay below the header AND the in-body nav row (the DOM
        // nav chrome is OS-composited UNDER the WebContentsView, so the view must
        // leave room for it). Other kinds have no nav row — only browser insets it.
        const rect = overlayBounds(n, c, physicalOffset, scaleFactor, HEADER_H + BROWSER_NAV_H);
        const zoom = overlayContentZoom(c, scaleFactor);
        window.mosaic.browser.setBounds({ id: n.id, displayId, rect, zoom });
        overlayBoundsRef.current[n.id] = rect;
      }
      // Reap rects for ids that are no longer browser nodes (removed or retyped).
      for (const id of Object.keys(overlayBoundsRef.current)) {
        if (!live.has(id)) delete overlayBoundsRef.current[id];
      }
    },
    [displayId],
  );

  // SITE 1 — the React render path: re-push on every steady-state camera/node/
  // offset/scaleFactor change (pan, a node move/add/remove, a monitor reassign).
  // Runs AFTER the stateRef-sync effect above (effects fire in declaration order),
  // so it reads the just-committed view. The tween's per-frame pushes are SITE 2.
  useEffect(() => {
    pushOverlayBounds(camera);
  }, [camera, nodes, physicalOffset, scaleFactor, pushOverlayBounds]);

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

  // F2 ctrl-zoom: the rAF camera tween. applyFrame writes the world container
  // transform + grid background-position straight to the DOM each frame (no
  // setCamera, no re-render); commit dispatches the ONE final setCamera that
  // snaps every window of the canvas to the fit frame (D3/D4). Both derive their
  // geometry from worldContainerTransform exactly as the render below does, so the
  // animated frames are pixel-identical to the eventual store-driven render.
  const applyFrame = useCallback((c: Camera): void => {
    const { physicalOffset, scaleFactor } = stateRef.current;
    const world = worldRef.current;
    const view = containerRef.current;
    const t = worldContainerTransform(c, physicalOffset, scaleFactor);
    if (world) world.style.transform = `translate(${t.translateX}px, ${t.translateY}px) scale(${t.scale})`;
    if (view) {
      // The grid origin is the world container's translate (same formula); reuse
      // `t` rather than re-deriving it, so the animated grid can't drift.
      const cell = (GRID_CELL * c.zoom) / scaleFactor;
      view.style.backgroundSize = `${cell}px ${cell}px`;
      view.style.backgroundPosition = `${t.translateX}px ${t.translateY}px`;
    }
    // SITE 2 — the focal-zoom tween writes the world transform with NO React
    // render, so push the SAME camera to the native overlay right here or it lags
    // the DOM the whole tween (a recorded re-open trigger for the browser kind).
    pushOverlayBounds(c);
  }, [pushOverlayBounds]);

  const commit = useCallback((c: Camera): void => {
    const { canvasId } = stateRef.current;
    if (canvasId) dispatchCanvas({ type: 'setCamera', canvasId, camera: c });
  }, []);

  const cameraAnimation = useCameraAnimation({ applyFrame, commit });

  // A wheel/pan/external setCamera while the tween is in flight moves the camera
  // out from under it — cancel so the user's input wins, not the abandoned fit
  // target (F2-A8). The store `camera` changing on a frame the animation did NOT
  // commit means a competing change arrived; cancel any in-flight tween. (During
  // the tween itself only refs move, so `camera` is unchanged until the final
  // commit, which is harmless to "cancel" — cancel() is idempotent and the loop
  // has already cleared itself.)
  useEffect(() => {
    cameraAnimation.cancel();
  }, [camera, cameraAnimation]);

  const onCtrlZoomNode = useCallback(
    (nodeId: string): void => {
      const { nodes, physicalOffset, scaleFactor, camera } = stateRef.current;
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const target = fitNodeCamera(
        { x: node.x, y: node.y, width: node.width, height: node.height },
        { width: window.innerWidth, height: window.innerHeight },
        { topInset: BAR_H, margin: FIT_MARGIN, minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM, physicalOffset, scaleFactor },
      );
      // Animate from the LIVE camera (reads the ref, so a mid-flight retarget
      // starts from where the running tween currently is — no jump, F2-A7).
      cameraAnimation.animateTo(camera, target);
    },
    [cameraAnimation],
  );

  useCamera(containerRef, canvasId, camera, physicalOffset, scaleFactor, locked, {
    onShiftPanChange: setShiftPanning,
    onCtrlZoomNode,
    // F7-D7: empty-canvas dismissal runs at the TOP of the gate, BEFORE the pan
    // gate, then falls through — so the same press closes the menu AND still pans.
    closeMenu,
  });

  // F7-D1: a double-click on EMPTY canvas now OPENS the add-menu instead of
  // spawning directly. Keep the original trigger + guard (target is the viewport
  // container, a canvas is assigned, not locked). Capture TWO things: the clamped
  // viewport-CSS anchor (where the chrome panel renders) and the FROZEN DPI-aware
  // world spawn point (F7-D2/F7-D3) — both stored together in one MenuState slot.
  const onDoubleClick = (e: ReactMouseEvent): void => {
    // Lock (D5): spawn is a viewport mutation — suppressed while locked.
    if (locked || e.target !== e.currentTarget || !canvasId) return;
    const world = clientToWorld(e.clientX, e.clientY);
    const el = containerRef.current;
    if (!world || !el) return;
    const rect = el.getBoundingClientRect();
    const anchor = clampMenuAnchor(
      { x: e.clientX - rect.left, y: e.clientY - rect.top },
      { width: window.innerWidth, height: window.innerHeight },
      { width: MENU_W, height: MENU_H },
      { gutter: MENU_GUTTER, topInset: BAR_H },
    );
    setMenu({ screenX: anchor.x, screenY: anchor.y, world });
  };

  // F7: spawn a node of `kind` at the FROZEN double-click world point (NOT
  // recomputed — F7-D3), offset so the draggable HEADER lands under the cursor
  // (F7-D4: x left by HEADER_H, y up by half the header — both in world px,
  // zoom-independent). A fresh uuid id, default node size; appended last so it is
  // highest under F4's insertion order (F7-D6). The variant's own resource field is
  // set per kind (terminal → ptyId; browser → a neutral default url). Then close.
  const spawn = useCallback(
    (kind: NodeKind): void => {
      if (!menu || !canvasId) return;
      const id = crypto.randomUUID();
      const base = {
        id,
        canvasId,
        x: menu.world.x - HEADER_H,
        y: menu.world.y - HEADER_H / 2,
        width: NODE_W,
        height: NODE_H,
      };
      // Exhaustive over NodeKind (no `default`): adding a 5th kind is a compile
      // error here (the `never` guard), so a new kind can never silently fall
      // through to a terminal — it must declare its own spawn arm.
      switch (kind) {
        case 'terminal':
          dispatchCanvas({ type: 'addNode', node: { ...base, kind: 'terminal', ptyId: id } });
          break;
        case 'browser':
          dispatchCanvas({ type: 'addNode', node: { ...base, kind: 'browser', url: 'https://example.com' } });
          break;
        case 'files':
          // `cwd: ''` ⇒ the allowed root (the home dir) — main maps the empty path, so
          // the renderer needs no absolute root path it can't compute (T5.9).
          dispatchCanvas({ type: 'addNode', node: { ...base, kind: 'files', cwd: '' } });
          break;
        case 'editor':
          // No `path` ⇒ a scratch buffer (T5.10). A files node opens a FILE by
          // dispatching an editor node WITH a `path`; this menu spawn is the empty case.
          dispatchCanvas({ type: 'addNode', node: { ...base, kind: 'editor' } });
          break;
        default: {
          const _exhaustive: never = kind;
          return _exhaustive;
        }
      }
      setMenu(null);
    },
    [menu, canvasId],
  );

  // F7: Escape dismisses the open menu (the keyboard end-path; AddMenu also handles
  // Escape while focused, but this covers the case focus has left the menu). Bound
  // only while a menu is open and cleaned up on close/unmount.
  useEffect(() => {
    if (!menu) return;
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') closeMenu();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu, closeMenu]);

  // Raise (F4): bring a node to the front on a plain left-button press. The single
  // owner of the raise precedence gate — both dispatch sites below (the node-wrapper
  // body press and startDrag's header press) call this, so the guard can't drift.
  // Wrapped by the lock check (lock > shift-pan > ctrl-zoom > raise > normal): a
  // locked workspace suppresses raise like every viewport mutation, and a held
  // Shift/Ctrl or non-primary button defers to its higher tier (D-Q4). Dispatched
  // explicitly at each site, not via bubble order (D-Q2); decoupled from focus
  // (D-Q3); the reducer's same-reference no-op skips the broadcast when already on top.
  const raiseOnPress = (e: ReactPointerEvent, id: string): void => {
    if (!locked && shouldRaiseOnPointerDown(e)) dispatchCanvas({ type: 'raiseNode', id });
  };

  // Dragging a node is broadcast as scene.drag — a WORLD-space grab offset, hence
  // monitor-independent — so whichever window the cursor is physically over drives
  // the node. Pointer events can't cross BrowserWindows, so this hand-off is what
  // carries a node across the bezel onto the next monitor. Grabbing just sets the
  // drag (optimistically local, then reconciled by main's echo) so the owning
  // window starts driving on the next pointer move with no round-trip wait.
  const startDrag = (e: ReactPointerEvent, node: CanvasNode): void => {
    // Shift = pan the canvas, not drag the node (F3, precedence shift-pan > raise
    // > normal). Ctrl = focal-zoom the node (F2, ctrl-zoom > raise > normal).
    // Return BEFORE stopPropagation in either case so the modified header press
    // falls through to useCamera's capture-phase container listener, which owns
    // both gestures. Single, easily-vetoable guards — a higher-precedence lock
    // stream wraps them. (Order: shift-pan ranks above ctrl-zoom, but each just
    // bails here; the shared precedence policy decides the winner in the gate.)
    if (e.shiftKey || e.ctrlKey) return;
    // Raise at the TOP of startDrag (D-Q2) so a node grabbed from behind comes
    // forward as it moves — runs before stopPropagation, so the header press raises.
    raiseOnPress(e, node.id);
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
  // Grid lives in the same physical→CSS space as the world: the cell size is
  // divided by scaleFactor so the grid is the same physical size on every monitor,
  // and its origin IS the world container's translate, so it stays glued to the
  // content across a DPI seam. `applyFrame` mirrors this exactly per animation frame.
  const gridCell = (GRID_CELL * camera.zoom) / scaleFactor;
  const viewport: CSSProperties = {
    position: 'relative',
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    background: '#0b0d12',
    backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.05) 1px, transparent 1px)',
    backgroundSize: `${gridCell}px ${gridCell}px`,
    backgroundPosition: `${t.translateX}px ${t.translateY}px`,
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
      return {
        scaleFactor,
        physicalOffset,
        camera,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        // The MAIN-computed overlay rect per browser node (NOT the placeholder's
        // boundingBox) — what the DPI-alignment e2e asserts across the 125% seam.
        overlayBounds: overlayBoundsRef.current,
      };
    };
    return () => {
      delete w.__diag;
    };
  }, []);

  return (
    <div ref={containerRef} style={viewport} onDoubleClick={onDoubleClick}>
      <div
        ref={worldRef}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          transformOrigin: '0 0',
          transform: `translate(${t.translateX}px, ${t.translateY}px) scale(${t.scale})`,
        }}
      >
        {nodes.map((n) => {
          const Body = NODE_BODIES[n.kind];
          // The terminal's body keys on its PTY id (its long-lived resource handle); the
          // owned-node kinds key on the node id. NODE_BODIES is exhaustive over NodeKind,
          // so no kind silently falls back to a terminal (the T5.1 audit's must-fix).
          const bodyId = n.kind === 'terminal' ? n.ptyId : n.id;
          return (
            <div
              key={n.id}
              data-node-id={n.id}
              // Raise (F4): a body press bubbles here (header presses raise via startDrag
              // + stopPropagation before reaching this handler). We deliberately do NOT
              // stopPropagation — the pan gate (useCamera, isPan) already ignores a left
              // press whose target is a node child, so leaving propagation intact lets the
              // capture-phase precedence gate (shift-pan / ctrl-zoom) still observe it.
              onPointerDown={(e) => raiseOnPress(e, n.id)}
              style={{ ...nodeStyle, left: n.x, top: n.y, width: n.width, height: n.height }}
            >
              <div style={headerStyle} onPointerDown={(e) => startDrag(e, n)}>
                <span style={headerLabel}>{n.id.slice(0, 8)}</span>
                <button
                  type="button"
                  aria-label="Close node"
                  title="Close"
                  style={closeButtonStyle}
                  // A press on ✕ must not start a header drag or a node raise; the
                  // click (after pointerup) dispatches the explicit close (removeNode),
                  // which main turns into the owned-resource teardown (kill PTY / destroy view).
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    dispatchCanvas({ type: 'removeNode', id: n.id });
                  }}
                >
                  ✕
                </button>
              </div>
              <div style={{ position: 'absolute', top: HEADER_H, left: 0, right: 0, bottom: 0 }}>
                <Body id={bodyId} />
              </div>
            </div>
          );
        })}
      </div>

      {/* F7 add-menu: a sibling of the world container, AFTER it in DOM, INSIDE the
          viewport so it positions in viewport CSS space (zIndex:20 — above nodes,
          below the AppBar's 30). v1 lists one item; the array is built to grow. */}
      {menu && (
        <AddMenu
          x={menu.screenX}
          y={menu.screenY}
          channelHue={channelHueValue}
          onDismiss={closeMenu}
          items={[
            { glyph: '>_', label: 'Terminal', sub: 'Claude Code session', onPick: () => spawn('terminal') },
            { glyph: '«»', label: 'Browser', sub: 'Web view', onPick: () => spawn('browser') },
            { glyph: '▤', label: 'Files', sub: 'File browser', onPick: () => spawn('files') },
            { glyph: '</>', label: 'Editor', sub: 'Code editor', onPick: () => spawn('editor') },
          ]}
        />
      )}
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

// The ✕ close affordance, pushed to the right end of the header (marginLeft:auto).
const closeButtonStyle: CSSProperties = {
  marginLeft: 'auto',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 18,
  height: 18,
  padding: 0,
  border: 'none',
  borderRadius: 4,
  background: 'transparent',
  color: '#e6e9ef',
  opacity: 0.5,
  fontSize: 11,
  lineHeight: 1,
  cursor: 'pointer',
};
