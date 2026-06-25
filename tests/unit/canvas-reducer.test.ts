import { describe, it, expect } from 'vitest';
import {
  applyCanvasAction,
  createCanvasState,
  DEFAULT_CAMERA,
  isCanvasNode,
  type CanvasNode,
  type CanvasState,
} from '../../src/shared/canvas';

const node = (id: string, canvasId = 'main', x = 0, y = 0): CanvasNode => ({
  kind: 'terminal',
  id,
  canvasId,
  x,
  y,
  width: 800,
  height: 480,
  ptyId: id,
});

/** A non-terminal variant, to prove the reducer is kind-agnostic and preserves
 *  both the `kind` discriminant and the variant's own field across mutations. */
const browserNode = (id: string, url = 'https://example.com', canvasId = 'main'): CanvasNode => ({
  kind: 'browser',
  id,
  canvasId,
  x: 0,
  y: 0,
  width: 800,
  height: 480,
  url,
});

describe('applyCanvasAction', () => {
  describe('assignMonitor', () => {
    it('assigns a monitor and creates the canvas camera on first use', () => {
      const next = applyCanvasAction(createCanvasState(), {
        type: 'assignMonitor',
        displayId: 'd1',
        canvasId: 'main',
      });
      expect(next.assignments).toEqual({ d1: 'main' });
      expect(next.cameras.main).toEqual(DEFAULT_CAMERA);
    });

    it('a second monitor on the same canvas reuses the one camera', () => {
      let s = applyCanvasAction(createCanvasState(), { type: 'assignMonitor', displayId: 'd1', canvasId: 'main' });
      const cameraRef = s.cameras.main;
      s = applyCanvasAction(s, { type: 'assignMonitor', displayId: 'd2', canvasId: 'main' });
      expect(s.assignments).toEqual({ d1: 'main', d2: 'main' });
      expect(s.cameras.main).toBe(cameraRef); // unchanged reference
    });

    it('reassigning a monitor moves it to the new canvas (and seeds that camera)', () => {
      let s = applyCanvasAction(createCanvasState(), { type: 'assignMonitor', displayId: 'd1', canvasId: 'main' });
      s = applyCanvasAction(s, { type: 'assignMonitor', displayId: 'd1', canvasId: 'other' });
      expect(s.assignments).toEqual({ d1: 'other' });
      expect(s.cameras.other).toEqual(DEFAULT_CAMERA);
    });
  });

  describe('setCamera', () => {
    it('sets a canvas camera independently of others', () => {
      let s = applyCanvasAction(createCanvasState(), { type: 'assignMonitor', displayId: 'd1', canvasId: 'a' });
      s = applyCanvasAction(s, { type: 'assignMonitor', displayId: 'd2', canvasId: 'b' });
      s = applyCanvasAction(s, { type: 'setCamera', canvasId: 'a', camera: { panX: 100, panY: 50, zoom: 2 } });
      expect(s.cameras.a).toEqual({ panX: 100, panY: 50, zoom: 2 });
      expect(s.cameras.b).toEqual(DEFAULT_CAMERA); // untouched
    });
  });

  describe('nodes', () => {
    it('adds a node', () => {
      const s = applyCanvasAction(createCanvasState(), { type: 'addNode', node: node('n1') });
      expect(s.nodes.n1).toEqual(node('n1'));
    });

    it('moves an existing node', () => {
      let s = applyCanvasAction(createCanvasState(), { type: 'addNode', node: node('n1') });
      s = applyCanvasAction(s, { type: 'moveNode', id: 'n1', x: 1200, y: -300 });
      expect(s.nodes.n1).toMatchObject({ x: 1200, y: -300 });
    });

    it('removes a node', () => {
      let s = applyCanvasAction(createCanvasState(), { type: 'addNode', node: node('n1') });
      s = applyCanvasAction(s, { type: 'removeNode', id: 'n1' });
      expect(s.nodes.n1).toBeUndefined();
    });

    it('moving or removing a missing node is a no-op (same reference)', () => {
      const s = applyCanvasAction(createCanvasState(), { type: 'addNode', node: node('n1') });
      expect(applyCanvasAction(s, { type: 'moveNode', id: 'ghost', x: 1, y: 1 })).toBe(s);
      expect(applyCanvasAction(s, { type: 'removeNode', id: 'ghost' })).toBe(s);
    });

    it('move/raise preserve a non-terminal variant: its kind discriminant AND its own field', () => {
      // A terminal-only assumption would drop `kind`/`url` here; the reducer must be kind-agnostic.
      let s = applyCanvasAction(createCanvasState(), { type: 'addNode', node: browserNode('b1', 'https://anthropic.com') });
      s = applyCanvasAction(s, { type: 'addNode', node: node('t2') }); // a second node so b1 isn't already on top
      s = applyCanvasAction(s, { type: 'moveNode', id: 'b1', x: 1200, y: -300 });
      const movedThenRaised = applyCanvasAction(s, { type: 'raiseNode', id: 'b1' });
      const b = movedThenRaised.nodes.b1;
      expect(b).toEqual({
        kind: 'browser',
        id: 'b1',
        canvasId: 'main',
        x: 1200,
        y: -300,
        width: 800,
        height: 480,
        url: 'https://anthropic.com',
      });
      expect(Object.keys(movedThenRaised.nodes)).toEqual(['t2', 'b1']); // raised to top
    });

    // ── Feature 4: raiseNode (reinsert last = highest paint order) ─────────────
    const three = (): CanvasState =>
      [node('n1'), node('n2'), node('n3')].reduce(
        (s, n) => applyCanvasAction(s, { type: 'addNode', node: n }),
        createCanvasState(),
      );

    it('raiseNode moves an interior node to the end of nodes, preserving the rest (AC1)', () => {
      const s = three();
      expect(Object.keys(s.nodes)).toEqual(['n1', 'n2', 'n3']);
      const next = applyCanvasAction(s, { type: 'raiseNode', id: 'n1' });
      expect(Object.keys(next.nodes)).toEqual(['n2', 'n3', 'n1']); // n1 last, n2/n3 order kept
      expect(next).not.toBe(s); // a real reorder is a new state
    });

    it('raising the already-top (last) node returns the SAME reference — no broadcast (AC2)', () => {
      const s = three();
      expect(applyCanvasAction(s, { type: 'raiseNode', id: 'n3' })).toBe(s);
    });

    it('raising a missing/unknown node id returns the SAME reference — no throw (AC3)', () => {
      const s = three();
      expect(applyCanvasAction(s, { type: 'raiseNode', id: 'ghost' })).toBe(s);
    });

    it('raiseNode never mutates the input and leaves the raised node fields untouched (AC4)', () => {
      const s = three();
      const frozen: CanvasState = { ...s, nodes: Object.freeze({ ...s.nodes }) as CanvasState['nodes'] };
      const before = { ...s.nodes.n1 };
      const next = applyCanvasAction(frozen, { type: 'raiseNode', id: 'n1' });
      // Reinsert builds a fresh `nodes` map, so freezing the original map can't throw.
      expect(Object.keys(next.nodes)).toEqual(['n2', 'n3', 'n1']);
      // The raised node is the SAME object, with every field intact (only order moved).
      expect(next.nodes.n1).toBe(s.nodes.n1);
      expect(next.nodes.n1).toEqual(before);
      expect(before).toEqual(node('n1')); // x,y,width,height,ptyId,canvasId all unchanged
    });
  });

  it('never mutates the input state', () => {
    const base: CanvasState = createCanvasState();
    const frozen = Object.freeze(base);
    // Each action against a frozen state must not throw (no in-place writes).
    expect(() => applyCanvasAction(frozen, { type: 'assignMonitor', displayId: 'd1', canvasId: 'main' })).not.toThrow();
    expect(() => applyCanvasAction(frozen, { type: 'addNode', node: node('n1') })).not.toThrow();
    expect(base).toEqual(createCanvasState()); // original still empty
  });
});

describe('isCanvasNode (IPC boundary guard for an untrusted renderer)', () => {
  const base = { id: 'n', canvasId: 'main', x: 10, y: 20, width: 800, height: 480 };

  it('accepts each valid variant', () => {
    expect(isCanvasNode({ ...base, kind: 'terminal', ptyId: 'p' })).toBe(true);
    expect(isCanvasNode({ ...base, kind: 'browser', url: 'https://x.test' })).toBe(true);
    expect(isCanvasNode({ ...base, kind: 'files', cwd: 'C:/x' })).toBe(true);
    expect(isCanvasNode({ ...base, kind: 'files', cwd: '' })).toBe(true); // '' = the allowed-root sentinel
    expect(isCanvasNode({ ...base, kind: 'editor', path: '/a/b.ts' })).toBe(true);
    expect(isCanvasNode({ ...base, kind: 'editor' })).toBe(true); // path optional (scratch buffer)
  });

  it('REJECTS an unknown or missing kind (the NODE_BODIES[unknown] render-crash vector)', () => {
    expect(isCanvasNode({ ...base, kind: 'video', src: 'x' })).toBe(false);
    expect(isCanvasNode({ ...base })).toBe(false); // no kind
    expect(isCanvasNode({ ...base, kind: 42 })).toBe(false);
  });

  it('rejects a variant missing its own field', () => {
    expect(isCanvasNode({ ...base, kind: 'terminal' })).toBe(false); // no ptyId
    expect(isCanvasNode({ ...base, kind: 'browser' })).toBe(false); // no url
    expect(isCanvasNode({ ...base, kind: 'files' })).toBe(false); // no cwd
    expect(isCanvasNode({ ...base, kind: 'editor', path: 42 })).toBe(false); // non-string path
  });

  it('rejects bad base geometry (missing id, non-finite or non-positive size)', () => {
    expect(isCanvasNode({ ...base, id: '', kind: 'terminal', ptyId: 'p' })).toBe(false);
    expect(isCanvasNode({ ...base, x: Number.NaN, kind: 'terminal', ptyId: 'p' })).toBe(false);
    expect(isCanvasNode({ ...base, width: 0, kind: 'terminal', ptyId: 'p' })).toBe(false);
    expect(isCanvasNode({ ...base, height: -5, kind: 'terminal', ptyId: 'p' })).toBe(false);
    expect(isCanvasNode(null)).toBe(false);
    expect(isCanvasNode('node')).toBe(false);
  });
});

describe('applyCanvasAction › removeCanvas', () => {
  it('reassigns the canvas monitors to reassignTo, drops its camera, removes its nodes', () => {
    let s = applyCanvasAction(createCanvasState(), { type: 'assignMonitor', displayId: 'd1', canvasId: 'main' });
    s = applyCanvasAction(s, { type: 'assignMonitor', displayId: 'd2', canvasId: 'other' });
    s = applyCanvasAction(s, { type: 'addNode', node: node('a', 'main') });
    s = applyCanvasAction(s, { type: 'addNode', node: node('b', 'other') });
    s = applyCanvasAction(s, { type: 'addNode', node: node('c', 'other') });

    const next = applyCanvasAction(s, { type: 'removeCanvas', canvasId: 'other', reassignTo: 'main' });

    expect(next.assignments).toEqual({ d1: 'main', d2: 'main' }); // d2 fell back to main
    expect(next.cameras.other).toBeUndefined(); // the removed canvas's camera is gone
    expect(Object.keys(next.nodes).sort()).toEqual(['a']); // only main's node survives
    expect(next.cameras.main).toBeDefined(); // the fallback still has its camera
  });

  it('is a no-op (same reference) when reassignTo === canvasId or the canvas does not exist', () => {
    const s = applyCanvasAction(createCanvasState(), { type: 'assignMonitor', displayId: 'd1', canvasId: 'main' });
    expect(applyCanvasAction(s, { type: 'removeCanvas', canvasId: 'main', reassignTo: 'main' })).toBe(s);
    expect(applyCanvasAction(s, { type: 'removeCanvas', canvasId: 'ghost', reassignTo: 'main' })).toBe(s);
  });
});
