import { useEffect, useRef, type RefObject } from 'react';
import type { Camera, Point } from '@shared/geometry';
import type { CanvasId } from '@shared/canvas';
import { dispatchCanvas } from '../store';

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/**
 * Wire pan (drag empty background, or middle-mouse anywhere) and zoom (wheel,
 * around the cursor) on the canvas viewport. Both dispatch setCamera for the
 * window's canvas, so every window of that canvas moves together. The live
 * camera is read through a ref so the native listeners never need re-binding.
 */
export const useCamera = (
  containerRef: RefObject<HTMLDivElement | null>,
  canvasId: CanvasId | undefined,
  camera: Camera,
  physicalOffset: Point,
  scaleFactor: number,
): void => {
  const stateRef = useRef({ canvasId, camera, physicalOffset, scaleFactor });
  useEffect(() => {
    stateRef.current = { canvasId, camera, physicalOffset, scaleFactor };
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onPointerDown = (e: PointerEvent): void => {
      const { canvasId, camera, scaleFactor } = stateRef.current;
      if (!canvasId) return;
      // Pan only when grabbing empty canvas or using the middle button — never
      // when interacting with a terminal node.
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
      const { canvasId, camera, physicalOffset, scaleFactor } = stateRef.current;
      if (!canvasId) return;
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

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('wheel', onWheel);
    };
  }, [containerRef]);
};
