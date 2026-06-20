import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { connectCanvasStore, useCanvasStore } from '../../src/renderer/store';
import { createScene, type Scene } from '../../src/shared/canvas';

const sceneWith = (entered: boolean): Scene => ({ ...createScene(), entered });

/**
 * connectCanvasStore implements a race guard: the async getState() initial fetch
 * must lose to any push (onState) that already arrived, or a stale snapshot
 * clobbers a newer one (the bug recorded in the project's memory). These drive a
 * controllable mock of window.mosaic.canvas to pin both orderings.
 */
describe('connectCanvasStore (getState vs push race)', () => {
  let onStateCb: ((scene: Scene) => void) | null;
  let resolveGet: ((scene: Scene) => void) | null;

  beforeEach(() => {
    onStateCb = null;
    resolveGet = null;
    const canvas = {
      getState: vi.fn(() => new Promise<Scene>((resolve) => (resolveGet = resolve))),
      onState: vi.fn((cb: (scene: Scene) => void) => {
        onStateCb = cb;
        return () => {};
      }),
      dispatch: vi.fn(),
      setEntered: vi.fn(),
      setDrag: vi.fn(),
    };
    vi.stubGlobal('window', { mosaic: { canvas } });
    useCanvasStore.setState({ scene: createScene(), ready: false });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('a push that arrives before getState resolves is NOT clobbered by the late fetch', async () => {
    connectCanvasStore();

    const pushed = sceneWith(true);
    onStateCb?.(pushed); // a live broadcast lands first
    expect(useCanvasStore.getState().scene).toBe(pushed);

    resolveGet?.(sceneWith(false)); // …then the stale initial fetch resolves and must lose
    await Promise.resolve();
    await Promise.resolve();
    expect(useCanvasStore.getState().scene).toBe(pushed);
  });

  it('uses the fetched scene (and marks ready) when getState wins the race', async () => {
    connectCanvasStore();

    const fetched = sceneWith(true);
    resolveGet?.(fetched);
    await Promise.resolve();
    await Promise.resolve();

    expect(useCanvasStore.getState().scene).toBe(fetched);
    expect(useCanvasStore.getState().ready).toBe(true);
  });
});
