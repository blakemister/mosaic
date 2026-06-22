import { useEffect, useRef, useState } from 'react';
import type { Camera } from '@shared/geometry';

/** Ease-out cubic — fast start, gentle settle (matches the focal-zoom feel). */
export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

/** Default tween duration (ms): the ~220–260ms ease-out the spec calls for. */
export const DURATION_MS = 240;

/** Whether the user asked to minimize motion (reduced-motion ⇒ snap, no tween). */
const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The two sinks the camera tween drives. */
export type CameraAnimationHandlers = {
  /**
   * Apply one interpolated frame LOCALLY — a direct ref write to the world
   * container transform + grid background-position (NO setCamera, no React
   * re-render). Called on every animation frame in the initiating window only.
   */
  applyFrame: (camera: Camera) => void;
  /**
   * Commit the FINAL camera exactly once — a single `setCamera` dispatch that
   * broadcasts to every window of the canvas and snaps the others to this frame.
   * After it runs, normal store-driven rendering resumes (D3/D4).
   */
  commit: (camera: Camera) => void;
};

/** The animator handle: start a tween to a target, or cancel any in flight. */
export type CameraAnimation = {
  /**
   * Animate the camera from `from` to `target` via a local rAF ease-out loop,
   * committing exactly one `setCamera` at the end (D6/F2-A6). Calling it again
   * mid-flight RETARGETS cleanly: the prior loop is cancelled and a fresh tween
   * runs from the supplied (live) camera to the new target (F2-A7). Under
   * `prefers-reduced-motion` it skips interpolation and commits immediately
   * (F2-A5).
   */
  animateTo: (from: Camera, target: Camera) => void;
  /**
   * Cancel any in-flight tween with NO commit — used when a competing camera
   * change (wheel/pan/external setCamera) moves the camera out from under the
   * animation (F2-A8). Idempotent.
   */
  cancel: () => void;
};

/** Injectable scheduling + motion-preference primitives — real ones by default,
 *  faked in unit tests so the rAF loop runs deterministically without a browser. */
export type TweenEnv = {
  now: () => number;
  raf: (cb: (now: number) => void) => number;
  caf: (handle: number) => void;
  reducedMotion: () => boolean;
  durationMs?: number;
};

const realEnv: TweenEnv = {
  now: () => performance.now(),
  raf: (cb) => requestAnimationFrame(cb),
  caf: (handle) => cancelAnimationFrame(handle),
  reducedMotion: prefersReducedMotion,
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Pure (React-free) camera-tween engine — the heart of the F2 focal animation,
 * extracted so it is unit-testable with faked rAF + timers (matching how `isPan`
 * / `fitNodeCamera` are pure-tested). `getHandlers` returns the LATEST sinks at
 * call time (the hook backs it with a ref so a stale closure can never commit).
 *
 * Owns every animation end-path in ONE place (lessons #6): target reached
 * (commit once), retargeted (cancel + restart), cancelled (no commit), and — via
 * the hook's unmount effect calling `cancel()` — teardown. Exactly one `commit`
 * runs per `animateTo` that reaches its target; per-frame work is `applyFrame`
 * only, so there is no per-frame `setCamera` IPC fan-out (D3/D4/F2-A6).
 */
export const createCameraTween = (
  getHandlers: () => CameraAnimationHandlers,
  env: TweenEnv = realEnv,
): CameraAnimation => {
  const duration = env.durationMs ?? DURATION_MS;
  let handle: number | null = null;

  const cancel = (): void => {
    if (handle !== null) {
      env.caf(handle);
      handle = null;
    }
  };

  const animateTo = (from: Camera, target: Camera): void => {
    // Retarget: kill any in-flight loop first so only one tween is ever live.
    cancel();
    // Reduced-motion (F2-A5): snap — commit once, no multi-frame tween.
    if (env.reducedMotion()) {
      getHandlers().commit(target);
      return;
    }
    const start = env.now();
    const frame = (now: number): void => {
      const t = Math.min(1, (now - start) / duration);
      const k = easeOutCubic(t);
      if (t >= 1) {
        // Final frame: commit the EXACT target once (avoid float drift from the
        // interpolation) and let store-driven rendering take over. Clear the
        // handle BEFORE commit so a re-entrant commit can't double-stop.
        handle = null;
        getHandlers().commit(target);
        return;
      }
      getHandlers().applyFrame({
        panX: lerp(from.panX, target.panX, k),
        panY: lerp(from.panY, target.panY, k),
        zoom: lerp(from.zoom, target.zoom, k),
      });
      handle = env.raf(frame);
    };
    handle = env.raf(frame);
  };

  return { animateTo, cancel };
};

/**
 * Hand-rolled rAF camera tween for the F2 ctrl-zoom focal animation (D5). The
 * repo has no tween library; the thin React shell here owns the latest-handlers
 * ref and the unmount cancel, delegating the loop to {@link createCameraTween}.
 *
 * The animation runs only in the initiating window: each frame is a local ref
 * write via `handlers.applyFrame`; exactly one `setCamera` is committed at the end
 * via `handlers.commit`, which broadcasts once and snaps the canvas's other
 * windows to the final frame (D3 — no per-frame IPC fan-out).
 */
export const useCameraAnimation = (handlers: CameraAnimationHandlers): CameraAnimation => {
  // Latest closures + the live engine live in refs, mutated/read ONLY inside
  // effects and the returned event-time callbacks — never during render — so a
  // stale `commit`/`applyFrame` can't be captured and a torn-down window can't
  // keep a tween alive.
  const handlersRef = useRef(handlers);
  const engineRef = useRef<CameraAnimation | null>(null);

  useEffect(() => {
    handlersRef.current = handlers;
  });

  // Build the engine after mount (so no ref is read at render time); cancel any
  // in-flight tween on unmount (no leaked frame / late commit).
  useEffect(() => {
    const engine = createCameraTween(() => handlersRef.current);
    engineRef.current = engine;
    return () => {
      engine.cancel();
      engineRef.current = null;
    };
  }, []);

  // A STABLE wrapper (lazy state init, never re-created) so CanvasView's
  // cancel-on-competing-input effect doesn't re-fire on a changing identity. Each
  // method delegates to the live engine when called (event handler / effect), so
  // it reads `engineRef.current` only after render, never during it.
  const [api] = useState<CameraAnimation>(() => ({
    animateTo: (from, target) => engineRef.current?.animateTo(from, target),
    cancel: () => engineRef.current?.cancel(),
  }));

  return api;
};
