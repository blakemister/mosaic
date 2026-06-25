import { describe, it, expect } from 'vitest';
import {
  applyCanvasAction,
  createScene,
  minimapRects,
  type CanvasAction,
  type Scene,
} from '../../src/shared/canvas';

/**
 * F5 — the pure Scene→world-rects selector behind the minimap. Tested without
 * React: per-canvas scoping (F5-AC3), 1:1 marker/node parity across add/move/
 * remove (F5-AC5), the null-view guard (F5-AC8), and physical-frame placement of
 * the monitor outlines (F5-D6 / F5-AC2) asserted ABSOLUTELY over scaleFactor ∈
 * {1, 1.25} with a non-zero world offset — a round-trip alone is insufficient
 * (lessons #1).
 */

const apply = (scene: Scene, ...actions: CanvasAction[]): Scene => ({
  ...scene,
  canvas: actions.reduce(applyCanvasAction, scene.canvas),
});

/** Two 1920-wide monitors (A, B) on canvas 'main', 50px bezel (mirrors canvas-view.test). */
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

const node = (id: string, x: number, y: number, canvasId = 'main') => ({
  type: 'addNode' as const,
  node: { kind: 'terminal' as const, id, canvasId, x, y, width: 800, height: 480, ptyId: id },
});

describe('minimapRects', () => {
  it('returns null for an unassigned display (F5-AC8)', () => {
    expect(minimapRects(createScene(), 'X')).toBeNull();
    // A display that exists but has no canvas assignment is also null.
    const s: Scene = { ...createScene(), displays: [{ id: 'X', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }] };
    expect(minimapRects(s, 'X')).toBeNull();
  });

  it('reports this canvas id and one outline per monitor on it', () => {
    const r = minimapRects(baseScene(), 'A');
    expect(r?.canvasId).toBe('main');
    expect(r?.monitorRects.map((m) => m.id).sort()).toEqual(['A', 'B']);
  });

  it('places monitor outlines in the PHYSICAL frame: bezel-inset offset + DIP×sf width (F5-D6)', () => {
    // A is the anchor (offset 0); B sits 1920 + 50 bezel = 1970 world px right.
    const r = minimapRects(baseScene(), 'A');
    const a = r?.monitorRects.find((m) => m.id === 'A');
    const b = r?.monitorRects.find((m) => m.id === 'B');
    expect(a).toEqual({ id: 'A', x: 0, y: 0, width: 1920, height: 1080 });
    expect(b).toEqual({ id: 'B', x: 1970, y: 0, width: 1920, height: 1080 });
  });

  it('mixed-DPI: M outline left edge is world x=1920 (A physical width), NOT 1536 DIP (F5-AC2)', () => {
    // A 1920@100% + M 1536-DIP@125% (= 1920 physical) on one canvas, bezel 0.
    const s = apply(
      {
        ...createScene(),
        displays: [
          { id: 'A', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
          { id: 'M', bounds: { x: 1920, y: 0, width: 1536, height: 960 }, scaleFactor: 1.25 },
        ],
        bezelPx: 0,
      },
      { type: 'assignMonitor', displayId: 'A', canvasId: 'main' },
      { type: 'assignMonitor', displayId: 'M', canvasId: 'main' },
    );
    const r = minimapRects(s, 'M');
    const a = r?.monitorRects.find((m) => m.id === 'A');
    const m = r?.monitorRects.find((m) => m.id === 'M');
    // ABSOLUTE physical-frame placement:
    expect(a).toEqual({ id: 'A', x: 0, y: 0, width: 1920, height: 1080 });
    expect(m?.x).toBe(1920); // A's TRUE physical width — NOT 1536, the DIP width
    expect(m?.width).toBeCloseTo(1536 * 1.25, 9); // 1920 physical px wide (DIP × sf)
    expect(m?.height).toBeCloseTo(960 * 1.25, 9); // 1200 physical px tall
    // A's right edge and M's left edge meet at the same world x → outlines abut.
    expect((a?.x ?? 0) + (a?.width ?? 0)).toBe(m?.x);
  });

  it('per-canvas scoping: a window on one canvas never sees the other canvas (F5-AC3)', () => {
    const s = apply(
      baseScene(),
      { type: 'assignMonitor', displayId: 'B', canvasId: 'other' },
      node('na', 100, 100, 'main'),
      node('nb', 200, 200, 'other'),
    );
    const a = minimapRects(s, 'A'); // window on 'main'
    const b = minimapRects(s, 'B'); // window on 'other'

    expect(a?.canvasId).toBe('main');
    expect(a?.monitorRects.map((m) => m.id)).toEqual(['A']); // only main's monitor
    expect(a?.nodeRects.map((n) => n.id)).toEqual(['na']); // only main's node

    expect(b?.canvasId).toBe('other');
    expect(b?.monitorRects.map((m) => m.id)).toEqual(['B']);
    expect(b?.nodeRects.map((n) => n.id)).toEqual(['nb']); // none of main's nodes
  });

  it('markers ↔ nodes 1:1 across add / move / remove (F5-AC5)', () => {
    let s = baseScene();
    expect(minimapRects(s, 'A')?.nodeRects).toHaveLength(0);

    // addNode → exactly one marker, at the node's world rect.
    s = apply(s, node('n1', 300, 400));
    let r = minimapRects(s, 'A');
    expect(r?.nodeRects).toHaveLength(1);
    expect(r?.nodeRects[0]).toEqual({ id: 'n1', x: 300, y: 400, width: 800, height: 480 });

    // a second node → two markers, count tracks the node set.
    s = apply(s, node('n2', 1000, 600));
    expect(minimapRects(s, 'A')?.nodeRects.map((n) => n.id).sort()).toEqual(['n1', 'n2']);

    // moveNode → the marker moves with the node (no add/remove).
    s = apply(s, { type: 'moveNode', id: 'n1', x: 1500, y: 50 });
    r = minimapRects(s, 'A');
    expect(r?.nodeRects).toHaveLength(2);
    expect(r?.nodeRects.find((n) => n.id === 'n1')).toEqual({ id: 'n1', x: 1500, y: 50, width: 800, height: 480 });

    // removeNode → exactly one fewer marker.
    s = apply(s, { type: 'removeNode', id: 'n1' });
    expect(minimapRects(s, 'A')?.nodeRects.map((n) => n.id)).toEqual(['n2']);
  });

  it('both windows of a shared canvas project the SAME nodes and outlines (spanning)', () => {
    const s = apply(baseScene(), node('n1', 100, 100));
    const a = minimapRects(s, 'A');
    const b = minimapRects(s, 'B');
    expect(a?.nodeRects).toEqual(b?.nodeRects); // every node visible to both
    // Outlines are placed in one shared frame, so both windows agree on them too.
    expect(a?.monitorRects).toEqual(b?.monitorRects);
  });
});
