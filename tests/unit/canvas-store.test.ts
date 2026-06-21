import { describe, it, expect, vi } from 'vitest';
import { CanvasStore } from '../../src/main/canvas-store';
import type { DisplayGeometry } from '../../src/shared/canvas';

const display: DisplayGeometry = { id: 'd1', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };

/** A store wired to a spy sink — what main injects is the BrowserWindow fan-out. */
const make = () => {
  const send = vi.fn();
  return { store: new CanvasStore(send), send };
};

describe('CanvasStore broadcast gating', () => {
  it('broadcasts once for a real change and fires onChange with the action', () => {
    const { store, send } = make();
    const onChange = vi.fn();
    store.setOnChange(onChange);

    const action = { type: 'assignMonitor', displayId: 'd1', canvasId: 'main' } as const;
    store.dispatch(action);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(store.scene);
    expect(onChange).toHaveBeenCalledWith(action);
  });

  it('skips the broadcast AND onChange when the reducer returns the same reference (no-op)', () => {
    const { store, send } = make();
    const onChange = vi.fn();
    store.setOnChange(onChange);

    store.dispatch({ type: 'moveNode', id: 'ghost', x: 1, y: 1 }); // no such node

    expect(send).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('dedupes a no-op setEntered and a redundant null setDrag', () => {
    const { store, send } = make(); // defaults: entered false, drag null
    store.setEntered(false); // unchanged
    store.setDrag(null); // already null — the documented multi-window double-release
    expect(send).not.toHaveBeenCalled();

    store.setEntered(true); // a real change
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('setLocked(true) flips scene.locked and broadcasts exactly once (AC2)', () => {
    const { store, send } = make(); // default: locked false
    expect(store.scene.locked).toBe(false);

    store.setLocked(true);

    expect(store.scene.locked).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(store.scene);
  });

  it('setLocked(false) on a fresh (unlocked) store is a no-op (dedup, AC2)', () => {
    const { store, send } = make(); // already unlocked
    store.setLocked(false);
    expect(send).not.toHaveBeenCalled();
    expect(store.scene.locked).toBe(false);
  });

  it('reflects the constructor locked argument in scene.locked (AC3)', () => {
    const send = vi.fn();
    const store = new CanvasStore(send, undefined, undefined, false, true);
    expect(store.scene.locked).toBe(true);
  });
});

describe('CanvasStore.batch', () => {
  it('coalesces a burst of changes into a single broadcast', () => {
    const { store, send } = make();
    store.batch(() => {
      store.dispatch({ type: 'assignMonitor', displayId: 'd1', canvasId: 'main' });
      store.dispatch({ type: 'assignMonitor', displayId: 'd2', canvasId: 'main' });
      store.setDisplays([display]);
    });
    expect(send).toHaveBeenCalledTimes(1); // one push for the whole burst, not three
    expect(send).toHaveBeenLastCalledWith(store.scene);
  });

  it('sends nothing when a batch made no real change', () => {
    const { store, send } = make();
    store.batch(() => {
      store.dispatch({ type: 'removeNode', id: 'ghost' }); // no-op
    });
    expect(send).not.toHaveBeenCalled();
  });
});
