import { useEffect, useRef, type RefObject } from 'react';
import type { Camera, Point } from '@shared/geometry';
import type { CanvasId, NodeId } from '@shared/canvas';
import { resolveInteraction } from '@shared/interaction';
import { dispatchCanvas } from '../store';

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/**
 * Optional callback slots threaded through the gate so sibling features (F2
 * ctrl-zoom, F7 menu) can fill their precedence tier without forking the single
 * capture-phase `onPointerDown` body. Today they are unused stubs — the skeleton
 * is built ONCE here so later tiers slot in by precedence, never by rewriting the
 * listener. See the shared policy: lock > shift-pan > ctrl-zoom > raise > normal.
 */
export type CameraCallbacks = {
  /** F2 fill: focal-zoom onto the node under the cursor on Ctrl+click. */
  onCtrlZoomNode?: (nodeId: NodeId) => void;
  /** F7 fill: dismiss any open transient (e.g. the add-to-canvas menu) on any pointerdown. */
  closeMenu?: () => void;
};

/**
 * Wire pan (drag empty background, or middle-mouse anywhere) and zoom (wheel,
 * around the cursor) on the canvas viewport. Both dispatch setCamera for the
 * window's canvas, so every window of that canvas moves together. The live
 * camera (and the `locked` flag) is read through a ref so the native listeners
 * never need re-binding.
 *
 * The pointerdown listener is bound in the CAPTURE phase and structured as the
 * shared interaction-precedence gate (X-1/X-2): `lock > shift-pan > ctrl-zoom >
 * raise > normal-interact`. F6 owns this skeleton and fills the TOP tier (lock,
 * an early-return) plus the bottom (normal pan). F2/F3/F4/F7 fill the middle
 * tiers in place — this single choke point is never forked.
 */
export const useCamera = (
  containerRef: RefObject<HTMLDivElement | null>,
  canvasId: CanvasId | undefined,
  camera: Camera,
  physicalOffset: Point,
  scaleFactor: number,
  locked: boolean,
  callbacks: CameraCallbacks = {},
): void => {
  const stateRef = useRef({ canvasId, camera, physicalOffset, scaleFactor, locked, callbacks });
  useEffect(() => {
    stateRef.current = { canvasId, camera, physicalOffset, scaleFactor, locked, callbacks };
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onPointerDown = (e: PointerEvent): void => {
      const { canvasId, camera, scaleFactor, locked } = stateRef.current;
      if (!canvasId) return;

      // ── Shared interaction-precedence gate (X-1/X-2) ──────────────────────
      // The fixed order `lock > shift-pan > ctrl-zoom > raise > normal-interact`
      // is resolved by the ONE pure policy in @shared/interaction; the gate acts
      // on the winning tier. Today only `lock` (top) and `normal` (bottom) are
      // live; F2/F3/F4 fill the middle tiers by widening `resolveInteraction`.
      const tier = resolveInteraction({ locked, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey });

      // Tier 0 — LOCK (F6, top of the order). When locked the workspace is a
      // fixed "default desktop": every viewport mutation is suppressed. Bail
      // before any pan/zoom/raise/menu logic, so lock wins ahead of all of them.
      if (tier === 'lock') return;

      // Tier 1 — SHIFT-PAN (F3 fills): pan even over a node when Shift is held.
      // Tier 2 — CTRL-ZOOM (F2 fills): focal-zoom the node under the cursor via
      //          callbacks.onCtrlZoomNode.
      // Tier 3 — RAISE (F4 fills): raise the clicked node to the top.
      // Tier 4 — MENU-DISMISS (F7 fills): callbacks.closeMenu on any pointerdown.
      // (No handlers exist for these yet — do NOT invent them here. They slot in
      //  above the normal-interact tier below, in precedence order.)

      // Tier 5 — NORMAL-INTERACT: pan only when grabbing empty canvas or using
      // the middle button — never when interacting with a terminal node.
      if (e.target !== el && e.button !== 1) return;
      e.preventDefault();
      const startPan = { x: camera.panX, y: camera.panY };
      const { zoom } = camera;
      const start = { x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);

      const move = (ev: PointerEvent): void => {
        // End if every button is up: a release off this window (e.g. over the
        // bezel gap) or a lost capture fires no pointerup on el, which would
        // otherwise leave the pan listener attached and re-pan on the next hover.
        // `buttons === 0` (not `& 1`) so a middle-button pan ends too.
        if (ev.buttons === 0) {
          end();
          return;
        }
        // World is physical px; a CSS-px drag of dx covers dx·scaleFactor/zoom of world.
        const dx = (ev.clientX - start.x) * scaleFactor;
        const dy = (ev.clientY - start.y) * scaleFactor;
        dispatchCanvas({
          type: 'setCamera',
          canvasId,
          camera: { panX: startPan.x - dx / zoom, panY: startPan.y - dy / zoom, zoom },
        });
      };
      const end = (): void => {
        el.releasePointerCapture?.(e.pointerId);
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', end);
        el.removeEventListener('pointercancel', end);
        window.removeEventListener('blur', end);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      window.addEventListener('blur', end);
    };

    const onWheel = (e: WheelEvent): void => {
      const { canvasId, camera, physicalOffset, scaleFactor, locked } = stateRef.current;
      if (!canvasId) return;
      // Lock (D5): zoom is a viewport mutation — suppress it while locked.
      if (locked) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const zoom = clamp(camera.zoom * Math.exp(-e.deltaY * 0.0015), MIN_ZOOM, MAX_ZOOM);
      // Keep the world point under the cursor fixed while zooming. The cursor's
      // world position factors in this monitor's fixed offset and DPI scale (world
      // is physical px, so a CSS-px cursor coord is scaled by scaleFactor).
      const factor = 1 / camera.zoom - 1 / zoom;
      const panX = camera.panX + (cx * scaleFactor + physicalOffset.x) * factor;
      const panY = camera.panY + (cy * scaleFactor + physicalOffset.y) * factor;
      dispatchCanvas({ type: 'setCamera', canvasId, camera: { panX, panY, zoom } });
    };

    // Capture phase (X-2): the gate must see the pointerdown before any node-level
    // handler so the precedence order is decided in this one place.
    el.addEventListener('pointerdown', onPointerDown, { capture: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', onPointerDown, { capture: true });
      el.removeEventListener('wheel', onWheel);
    };
  }, [containerRef]);
};
