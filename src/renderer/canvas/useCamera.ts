import { useEffect, useRef, type RefObject } from 'react';
import type { Camera, Point } from '@shared/geometry';
import type { CanvasId, NodeId } from '@shared/canvas';
import { resolveInteraction } from '@shared/interaction';
import { dispatchCanvas } from '../store';

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/**
 * Pure pan-gate predicate (F3, D4) — DOM-free so it is unit-testable without a
 * browser. A pointerdown starts a camera pan iff it lands on the empty canvas
 * (`target === el`), uses the middle button (`button === 1`, pans anywhere), or
 * is a Shift + primary press (`shiftKey && button === 0`, the F3 widening — pans
 * even over a terminal/object). Everything else (a plain press on a node, a
 * Shift+right-click) is left to normal interaction.
 */
export const isPan = (
  e: { target: EventTarget | null; button: number; shiftKey: boolean },
  el: EventTarget,
): boolean => e.target === el || e.button === 1 || (e.shiftKey && e.button === 0);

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
  /**
   * F7 (live): dismiss any open transient (the add-to-canvas menu) on any
   * pointerdown that is NOT inside the menu. Called at the TOP of the gate before
   * the pan path and falls through, so the same empty-canvas press that closes the
   * menu still starts a pan (F7-D7). A press inside the menu is exempted by the
   * `closest('[data-ui]')` guard.
   */
  closeMenu?: () => void;
  /**
   * F3 fill: a Shift-pan gesture started (`true`) or ended (`false`). CanvasView
   * drives the viewport `cursor` from this so it reads `grabbing` for the
   * gesture's whole duration and survives the per-frame re-renders the pan
   * dispatches trigger — a bare imperative `el.style.cursor` write would be
   * clobbered when React re-applies the inline `cursor`. Cleared on every
   * end-path (D5).
   */
  onShiftPanChange?: (active: boolean) => void;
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
      const { canvasId, camera, scaleFactor, locked, callbacks } = stateRef.current;
      if (!canvasId) return;

      // ── F7 menu-dismiss (top of the gate, BEFORE the pan gate — F7-D7) ────
      // Any pointerdown that reaches this single choke point dismisses an open
      // add-menu, EXCEPT a press inside the menu itself (the `data-ui` guard —
      // F7-D8 already stops those, this is belt-and-braces). Crucially it does
      // NOT return: it falls through, so an empty-canvas press both closes the
      // menu AND still starts a pan (and a node/header press still doesn't pan).
      if (!(e.target as Element | null)?.closest?.('[data-ui]')) callbacks.closeMenu?.();

      // ── Shared interaction-precedence gate (X-1/X-2) ──────────────────────
      // The fixed order `lock > shift-pan > ctrl-zoom > raise > normal-interact`
      // is resolved by the ONE pure policy in @shared/interaction; the gate acts
      // on the winning tier. Live tiers: `lock` (top), `shift-pan` (F3),
      // `ctrl-zoom` (F2), and `normal` (bottom); F4 fills raise by widening that
      // policy. The node under the press (if any) is resolved once here, in the
      // capture phase, so it beats xterm + the header's stopPropagation (F2 D1).
      const primaryButton = e.button === 0;
      const nodeEl = (e.target as HTMLElement | null)?.closest?.('[data-node-id]') ?? null;
      const tier = resolveInteraction({
        locked,
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey,
        primaryButton,
        onNode: nodeEl !== null,
      });

      // Tier 0 — LOCK (F6, top of the order). When locked the workspace is a
      // fixed "default desktop": every viewport mutation is suppressed. Bail
      // before any pan/zoom/raise/menu logic, so lock wins ahead of all of them.
      if (tier === 'lock') return;

      // Tier 1 — SHIFT-PAN (F3): Shift + primary press pans even over a node.
      // The capture phase runs before xterm's bubble-phase handlers and the node
      // header's stopPropagation, so this is the single place that can suppress
      // xterm's Shift+click selection-start without touching TerminalPane (D1):
      // preventDefault() + stopPropagation() here keep xterm from ever seeing the
      // press. The pan mode is latched now (D3) and held to release. The cursor
      // reads `grabbing` for the gesture's duration (D5), cleared on every
      // end-path. The pan math below is shared with empty-canvas/middle-button
      // pan — never forked.
      const shiftPan = tier === 'shift-pan';
      if (shiftPan) {
        e.stopPropagation();
      }

      // Tier 2 — CTRL-ZOOM (F2): Ctrl + primary press on a node flies the camera
      // to fit that node. The capture phase + stopPropagation here keep xterm and
      // the header from also acting on the press (no typing, no selection, no
      // header drag — D1/D2). Resolve the node id from the ancestor matched above
      // and hand it to CanvasView's onCtrlZoomNode; then bail before the pan gate.
      if (tier === 'ctrl-zoom') {
        const nodeId = nodeEl?.getAttribute('data-node-id');
        if (nodeId) {
          e.preventDefault();
          e.stopPropagation();
          callbacks.onCtrlZoomNode?.(nodeId);
        }
        return;
      }

      // Tier 3 — RAISE (F4): dispatched from CanvasView's node handlers, not here
      // (a plain on-node press resolves to `normal` so the wrapper owns the raise).
      // MENU-DISMISS (F7) runs at the TOP of this handler, before the pan gate, as
      // a side effect that falls through — it is NOT a precedence tier (it must not
      // suppress pan), so it is not resolved by `resolveInteraction`.

      // Tier 5 — NORMAL-INTERACT: pan only when grabbing empty canvas, using the
      // middle button, or Shift+primary (shift-pan, above) — never a plain press
      // on a terminal node. The pure `isPan` predicate is the single gate.
      if (!isPan(e, el)) return;
      e.preventDefault();
      const startPan = { x: camera.panX, y: camera.panY };
      const { zoom } = camera;
      const start = { x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
      // Cursor feedback (D5): grabbing for the duration of a Shift-pan only.
      // Driven through React state (onShiftPanChange) so it survives the
      // per-frame re-renders the pan dispatches trigger.
      if (shiftPan) callbacks.onShiftPanChange?.(true);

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
        // Clear the grabbing cursor on EVERY end-path (pointerup, buttons===0,
        // pointercancel, window blur) so a Shift-pan can never leave the cursor
        // wedged as `grabbing` (D5).
        if (shiftPan) callbacks.onShiftPanChange?.(false);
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
