import { useEffect, useRef, type RefObject } from 'react';
import type { Camera } from '@shared/geometry';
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
): void => {
  const stateRef = useRef({ canvasId, camera });
  useEffect(() => {
    stateRef.current = { canvasId, camera };
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onPointerDown = (e: PointerEvent): void => {
      const { canvasId, camera } = stateRef.current;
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
        const dx = ev.clientX - start.x;
        const dy = ev.clientY - start.y;
        dispatchCanvas({
          type: 'setCamera',
          canvasId,
          camera: { panX: startPan.x - dx / zoom, panY: startPan.y - dy / zoom, zoom },
        });
      };
      const up = (ev: PointerEvent): void => {
        el.releasePointerCapture(ev.pointerId);
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    };

    const onWheel = (e: WheelEvent): void => {
      const { canvasId, camera } = stateRef.current;
      if (!canvasId) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const zoom = clamp(camera.zoom * Math.exp(-e.deltaY * 0.0015), MIN_ZOOM, MAX_ZOOM);
      // Keep the world point under the cursor fixed while zooming.
      const panX = cx / camera.zoom + camera.panX - cx / zoom;
      const panY = cy / camera.zoom + camera.panY - cy / zoom;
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
