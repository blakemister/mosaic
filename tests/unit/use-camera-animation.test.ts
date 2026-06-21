import { describe, it, expect, vi } from 'vitest';
import { createCameraTween, type CameraAnimationHandlers, type TweenEnv } from '../../src/renderer/canvas/useCameraAnimation';
import type { Camera } from '../../src/shared/geometry';

/**
 * F2 ctrl-zoom — the pure rAF tween engine (extracted from the React hook so it
 * is unit-testable with faked rAF + timers, no browser). These pin the
 * load-bearing animation invariants: exactly ONE commit per tween (F2-A6 — no
 * per-frame setCamera fan-out), the reduced-motion snap (F2-A5), cancel stops the
 * loop (F2-A8), and a mid-flight retarget restarts cleanly (F2-A7).
 */

/** A controllable rAF/clock: frames advance only when `flush(now)` is called. */
const makeEnv = (reducedMotion = false): TweenEnv & { flush: (now: number) => void; pending: () => boolean } => {
  let nextHandle = 1;
  const queue = new Map<number, (now: number) => void>();
  let clock = 0;
  return {
    now: () => clock,
    raf: (cb) => {
      const h = nextHandle++;
      queue.set(h, cb);
      return h;
    },
    caf: (h) => {
      queue.delete(h);
    },
    reducedMotion: () => reducedMotion,
    durationMs: 240,
    // Advance the clock and fire whatever single frame is queued (the tween only
    // ever schedules one frame at a time, then re-schedules from inside it).
    flush(now) {
      clock = now;
      const entries = [...queue.entries()];
      queue.clear();
      for (const [, cb] of entries) cb(now);
    },
    pending() {
      return queue.size > 0;
    },
  };
};

const fromCam: Camera = { panX: 0, panY: 0, zoom: 1 };
const targetA: Camera = { panX: 100, panY: 50, zoom: 2 };
const targetB: Camera = { panX: -40, panY: 200, zoom: 4 };

const handlers = () => ({
  applyFrame: vi.fn<(camera: Camera) => void>(),
  commit: vi.fn<(camera: Camera) => void>(),
}) satisfies CameraAnimationHandlers;

describe('createCameraTween (F2 focal-zoom engine)', () => {
  it('runs intermediate frames then commits the EXACT target exactly once — F2-A6', () => {
    const env = makeEnv();
    const h = handlers();
    const tween = createCameraTween(() => h, env);

    tween.animateTo(fromCam, targetA); // schedules frame 1 at clock 0
    expect(env.pending()).toBe(true);

    // Two mid-flight frames: applyFrame fires, NO commit yet (no IPC fan-out).
    env.flush(80); // t = 80/240
    env.flush(160); // t = 160/240
    expect(h.applyFrame).toHaveBeenCalledTimes(2);
    expect(h.commit).not.toHaveBeenCalled();

    // Reaching/passing the duration commits ONCE with the exact target and stops.
    env.flush(240);
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.commit).toHaveBeenCalledWith(targetA);
    expect(env.pending()).toBe(false);

    // Intermediate frames interpolated between from and target (eased, monotone in).
    const firstFrame = h.applyFrame.mock.calls[0]![0] as Camera;
    expect(firstFrame.zoom).toBeGreaterThan(fromCam.zoom);
    expect(firstFrame.zoom).toBeLessThan(targetA.zoom);
  });

  it('reduced-motion SNAPS: one commit to target, no tween frames — F2-A5', () => {
    const env = makeEnv(true); // prefers-reduced-motion
    const h = handlers();
    const tween = createCameraTween(() => h, env);

    tween.animateTo(fromCam, targetA);
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.commit).toHaveBeenCalledWith(targetA);
    expect(h.applyFrame).not.toHaveBeenCalled(); // no interpolation at all
    expect(env.pending()).toBe(false); // nothing scheduled
  });

  it('cancel() stops the loop with NO commit — F2-A8', () => {
    const env = makeEnv();
    const h = handlers();
    const tween = createCameraTween(() => h, env);

    tween.animateTo(fromCam, targetA);
    env.flush(80); // one mid-flight frame
    tween.cancel(); // competing input cancels
    expect(env.pending()).toBe(false);

    // Any further clock advance does nothing — the frame was unscheduled.
    env.flush(240);
    env.flush(500);
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.applyFrame).toHaveBeenCalledTimes(1); // only the pre-cancel frame
  });

  it('cancel() is idempotent (safe to call when nothing is in flight)', () => {
    const env = makeEnv();
    const h = handlers();
    const tween = createCameraTween(() => h, env);
    expect(() => {
      tween.cancel();
      tween.cancel();
    }).not.toThrow();
    expect(h.commit).not.toHaveBeenCalled();
  });

  it('a second animateTo mid-flight RETARGETS cleanly: ends on B, one commit, not A — F2-A7', () => {
    const env = makeEnv();
    const h = handlers();
    const tween = createCameraTween(() => h, env);

    tween.animateTo(fromCam, targetA);
    env.flush(80); // partway to A
    // Retarget to B before A finishes. The A loop is cancelled (its queued frame
    // dropped); a fresh tween to B runs from the live camera.
    tween.animateTo(fromCam, targetB);

    // Drive the B tween to completion.
    env.flush(80 + 120);
    env.flush(80 + 240);

    // Exactly one commit, and it is B's target — A never committed.
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.commit).toHaveBeenCalledWith(targetB);
    expect(h.commit).not.toHaveBeenCalledWith(targetA);
    expect(env.pending()).toBe(false);
  });

  it('reads the LATEST handlers each call (no stale commit closure)', () => {
    const env = makeEnv(true); // snap path commits immediately
    let current = handlers();
    const tween = createCameraTween(() => current, env);

    // Swap the handlers AFTER constructing the tween; the next animateTo must use
    // the new commit, proving getHandlers() is read at call time (the hook's
    // latest-ref behavior).
    const next = handlers();
    current = next;
    tween.animateTo(fromCam, targetA);
    expect(next.commit).toHaveBeenCalledWith(targetA);
  });
});
