import { describe, it, expect } from 'vitest';
import {
  applyCanvasAction,
  canvasIds,
  createScene,
  monitorStrip,
  nextCanvasId,
  viewForDisplay,
  type CanvasAction,
  type Scene,
} from '../../src/shared/canvas';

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

describe('createScene', () => {
  it('defaults entered and locked to false (AC1)', () => {
    const s = createScene();
    expect(s.entered).toBe(false);
    expect(s.locked).toBe(false);
  });
});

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
      node: { kind: 'terminal', id: 'n1', canvasId: 'main', x: 100, y: 100, width: 800, height: 480, ptyId: 'n1' },
    });
    const a = viewForDisplay(s, 'A');
    const b = viewForDisplay(s, 'B');
    expect(a?.camera).toEqual(b?.camera);
    expect(a?.nodes.map((n) => n.id)).toEqual(['n1']);
    expect(b?.nodes.map((n) => n.id)).toEqual(['n1']); // same node visible to both windows
  });

  it('raiseNode reorders both windows of a shared canvas identically (F4 AC8)', () => {
    // Two overlapping nodes on 'main' (A added first, B second) — B starts on top.
    let s = apply(
      baseScene(),
      { type: 'addNode', node: { kind: 'terminal', id: 'A', canvasId: 'main', x: 100, y: 100, width: 800, height: 480, ptyId: 'A' } },
      { type: 'addNode', node: { kind: 'terminal', id: 'B', canvasId: 'main', x: 120, y: 120, width: 800, height: 480, ptyId: 'B' } },
    );
    // Both windows see [A, B] (insertion order = paint order, last = top).
    expect(viewForDisplay(s, 'A')?.nodes.map((n) => n.id)).toEqual(['A', 'B']);
    expect(viewForDisplay(s, 'B')?.nodes.map((n) => n.id)).toEqual(['A', 'B']);

    // Raise A → both windows now see [B, A] (A last/top). The mirror is one shared
    // canvas, so window 'B' reorders identically to window 'A'.
    s = apply(s, { type: 'raiseNode', id: 'A' });
    expect(viewForDisplay(s, 'A')?.nodes.map((n) => n.id)).toEqual(['B', 'A']);
    expect(viewForDisplay(s, 'B')?.nodes.map((n) => n.id)).toEqual(['B', 'A']);
  });

  it('isolates monitors on different canvases', () => {
    const s = apply(
      baseScene(),
      { type: 'assignMonitor', displayId: 'B', canvasId: 'other' },
      { type: 'addNode', node: { kind: 'terminal', id: 'na', canvasId: 'main', x: 0, y: 0, width: 800, height: 480, ptyId: 'na' } },
    );
    expect(viewForDisplay(s, 'A')?.nodes.map((n) => n.id)).toEqual(['na']);
    expect(viewForDisplay(s, 'B')?.nodes).toEqual([]); // B is on 'other' — sees nothing from 'main'
    // B keeps its real physical offset in the shared global frame (NOT reset to
    // zero), so moving it to its own canvas doesn't shift its view.
    expect(viewForDisplay(s, 'B')?.physicalOffset).toEqual({ x: 1970, y: 0 });
  });

  it('maps a vertically-stacked monitor to a positive y offset (2D layout, not just a row)', () => {
    const s = apply(
      {
        ...createScene(),
        displays: [
          { id: 'TOP', bounds: { x: 0, y: -1080, width: 1920, height: 1080 }, scaleFactor: 1 },
          { id: 'BOT', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
        ],
        bezelPx: 0,
      },
      { type: 'assignMonitor', displayId: 'TOP', canvasId: 'main' },
      { type: 'assignMonitor', displayId: 'BOT', canvasId: 'main' },
    );
    expect(viewForDisplay(s, 'TOP')?.physicalOffset).toEqual({ x: 0, y: 0 }); // global anchor (topmost)
    expect(viewForDisplay(s, 'BOT')?.physicalOffset).toEqual({ x: 0, y: 1080 });
  });

  it("passes a mixed-DPI monitor's scaleFactor through and counts the prior PHYSICAL width", () => {
    const s = apply(
      {
        ...createScene(),
        displays: [
          { id: 'A', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
          { id: 'M', bounds: { x: 1920, y: 0, width: 1536, height: 1080 }, scaleFactor: 1.25 }, // 1536 DIP = 1920 physical
        ],
        bezelPx: 0,
      },
      { type: 'assignMonitor', displayId: 'A', canvasId: 'main' },
      { type: 'assignMonitor', displayId: 'M', canvasId: 'main' },
    );
    const m = viewForDisplay(s, 'M');
    expect(m?.scaleFactor).toBe(1.25); // DPI passed through to the renderer
    expect(m?.physicalOffset).toEqual({ x: 1920, y: 0 }); // A's TRUE physical width, not its 1920 DIP
  });
});

describe('canvasIds', () => {
  it('lists every canvas with a camera or an assignment, de-duplicated', () => {
    const s = apply(
      baseScene(), // A, B both on 'main'
      { type: 'assignMonitor', displayId: 'B', canvasId: 'work' },
      { type: 'setCamera', canvasId: 'empty', camera: { panX: 0, panY: 0, zoom: 1 } },
    );
    expect(canvasIds(s.canvas).sort()).toEqual(['empty', 'main', 'work']);
  });
});

describe('nextCanvasId', () => {
  it('returns the smallest free canvas-N, skipping non-canvas ids like the default', () => {
    expect(nextCanvasId([])).toBe('canvas-1');
    expect(nextCanvasId(['main'])).toBe('canvas-1'); // not canvas-2 — the old length+1 overcount is gone
    expect(nextCanvasId(['main', 'canvas-1'])).toBe('canvas-2');
    expect(nextCanvasId(['canvas-2', 'canvas-1'])).toBe('canvas-3');
  });
});

describe('monitorStrip (the live monitor-count indicator)', () => {
  it('lists every present display in order, marking THIS window the current one', () => {
    const s = baseScene();
    const strip = monitorStrip(s, 'B');
    expect(strip.map((m) => m.id)).toEqual(['A', 'B']); // one slot per display
    expect(strip.map((m) => m.isCurrent)).toEqual([false, true]); // 'B' is "you are here"
  });

  it('tags each slot with the channel index of the canvas it is patched to', () => {
    // A on 'main' (channel 0), B reassigned to 'work' (channel 1).
    const s = apply(baseScene(), { type: 'assignMonitor', displayId: 'B', canvasId: 'work' });
    const order = canvasIds(s.canvas);
    const strip = monitorStrip(s, 'A');
    expect(strip.find((m) => m.id === 'A')?.channelIndex).toBe(order.indexOf('main'));
    expect(strip.find((m) => m.id === 'B')?.channelIndex).toBe(order.indexOf('work'));
    expect(order.indexOf('main')).not.toBe(order.indexOf('work')); // distinct channels → distinct hues
  });

  it('grows with the display set and leaves an unassigned monitor off (channel −1)', () => {
    const s: Scene = {
      ...baseScene(),
      displays: [
        { id: 'A', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
        { id: 'B', bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
        { id: 'C', bounds: { x: 3840, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }, // hot-plugged, unassigned
      ],
    };
    const strip = monitorStrip(s, 'A');
    expect(strip).toHaveLength(3); // the count tracks the live display set
    const c = strip.find((m) => m.id === 'C');
    expect(c?.canvasId).toBeNull();
    expect(c?.channelIndex).toBe(-1); // unassigned → neutral "off" hue
  });
});
