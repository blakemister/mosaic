import { describe, it, expect } from 'vitest';
import { applyCanvasAction, createScene, viewForDisplay, type CanvasAction, type Scene } from '../../src/shared/canvas';

const apply = (scene: Scene, ...actions: CanvasAction[]): Scene => ({
  ...scene,
  canvas: actions.reduce(applyCanvasAction, scene.canvas),
});

/** Two 1920-wide monitors (A, B) on one canvas 'main', 50px bezel. */
const baseScene = (): Scene => {
  const withDisplays: Scene = {
    ...createScene(),
    displays: [
      { id: 'A', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
      { id: 'B', bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
    ],
    bezelPx: 50,
  };
  return apply(
    withDisplays,
    { type: 'assignMonitor', displayId: 'A', canvasId: 'main' },
    { type: 'assignMonitor', displayId: 'B', canvasId: 'main' },
  );
};

describe('viewForDisplay', () => {
  it('returns null for a display with no canvas assigned', () => {
    expect(viewForDisplay(createScene(), 'X')).toBeNull();
  });

  it('gives the anchor monitor a zero offset and the next a bezel-inset offset', () => {
    const s = baseScene();
    expect(viewForDisplay(s, 'A')?.physicalOffset).toEqual({ x: 0, y: 0 });
    expect(viewForDisplay(s, 'B')?.physicalOffset).toEqual({ x: 1970, y: 0 }); // 1920 + 50 bezel
  });

  it('shares the camera and exposes every canvas node to both windows (spanning)', () => {
    const s = apply(baseScene(), {
      type: 'addNode',
      node: { id: 'n1', canvasId: 'main', ownerDisplayId: 'A', x: 100, y: 100, width: 800, height: 480, ptyId: 'n1' },
    });
    const a = viewForDisplay(s, 'A');
    const b = viewForDisplay(s, 'B');
    expect(a?.camera).toEqual(b?.camera);
    expect(a?.nodes.map((n) => n.id)).toEqual(['n1']);
    expect(b?.nodes.map((n) => n.id)).toEqual(['n1']); // same node visible to both windows
  });

  it('isolates monitors on different canvases', () => {
    const s = apply(
      baseScene(),
      { type: 'assignMonitor', displayId: 'B', canvasId: 'other' },
      { type: 'addNode', node: { id: 'na', canvasId: 'main', ownerDisplayId: 'A', x: 0, y: 0, width: 800, height: 480, ptyId: 'na' } },
    );
    expect(viewForDisplay(s, 'A')?.nodes.map((n) => n.id)).toEqual(['na']);
    expect(viewForDisplay(s, 'B')?.nodes).toEqual([]); // B is on 'other' — sees nothing from 'main'
    // B keeps its real physical offset in the shared global frame (NOT reset to
    // zero), so moving it to its own canvas doesn't shift its view.
    expect(viewForDisplay(s, 'B')?.physicalOffset).toEqual({ x: 1970, y: 0 });
  });
});
