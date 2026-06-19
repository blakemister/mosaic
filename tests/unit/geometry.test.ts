import { describe, it, expect } from 'vitest';
import {
  pickAnchor,
  monitorWorldOffset,
  worldToScreen,
  screenToWorld,
  worldContainerTransform,
  screenToWorldPoint,
  groupByCanvas,
} from '../../src/shared/geometry';
import type { Bounds, Camera, DisplayInput, Point, ScreenTransform } from '../../src/shared/geometry';

// ── helpers ─────────────────────────────────────────────────────────────────

/** A 1920×1080 monitor at virtual-desktop (x, y) with a given DPI scale. */
const mon = (x: number, y: number, scaleFactor = 1, width = 1920, height = 1080): Bounds & { scaleFactor: number } => ({
  x,
  y,
  width,
  height,
  scaleFactor,
});

const display = (id: string, canvasId: string, b: Bounds, scaleFactor = 1): DisplayInput => ({
  id,
  canvasId,
  bounds: b,
  scaleFactor,
});

// ── pickAnchor ────────────────────────────────────────────────────────────

describe('pickAnchor', () => {
  it('returns the only monitor for a single-monitor group', () => {
    const a = mon(0, 0);
    expect(pickAnchor([a])).toBe(a);
  });

  it.each([
    {
      name: 'two left-to-right → leftmost',
      monitors: [mon(1920, 0), mon(0, 0)],
      expected: { x: 0, y: 0 },
    },
    {
      name: 'three left-to-right → leftmost',
      monitors: [mon(3840, 0), mon(1920, 0), mon(0, 0)],
      expected: { x: 0, y: 0 },
    },
    {
      name: 'negative coords → most-negative x wins',
      monitors: [mon(0, 0), mon(-1920, 0), mon(1920, 0)],
      expected: { x: -1920, y: 0 },
    },
    {
      name: 'tie on x → topmost (smallest y) wins',
      monitors: [mon(0, 1080), mon(0, 0), mon(0, 540)],
      expected: { x: 0, y: 0 },
    },
    {
      name: 'tie on x with negative y → most-negative y wins',
      monitors: [mon(0, 0), mon(0, -1080)],
      expected: { x: 0, y: -1080 },
    },
  ])('$name', ({ monitors, expected }) => {
    const anchor = pickAnchor(monitors);
    expect({ x: anchor.x, y: anchor.y }).toEqual(expected);
  });

  it('throws on an empty group (fail fast)', () => {
    expect(() => pickAnchor([])).toThrow(/empty/i);
  });
});

// ── monitorWorldOffset: bezel ON (50px) vs OFF (0px) ────────────────────────

describe('monitorWorldOffset', () => {
  // Three monitors laid left→right at x = 0, 1920, 3840; anchor is the leftmost.
  const m0 = mon(0, 0);
  const m1 = mon(1920, 0);
  const m2 = mon(3840, 0);
  const ltr = [m0, m1, m2];
  const anchor = pickAnchor(ltr);

  it.each([
    // bezelPx = 0 → gapless: offset.x is exactly (monitor.x − anchor.x)
    { name: '0px bezel · monitor 0 (anchor)', monitor: m0, bezel: 0, expected: { x: 0, y: 0 } },
    { name: '0px bezel · monitor 1', monitor: m1, bezel: 0, expected: { x: 1920, y: 0 } },
    { name: '0px bezel · monitor 2', monitor: m2, bezel: 0, expected: { x: 3840, y: 0 } },
    // bezelPx = 50 → one bezel per seam to the left.
    { name: '50px bezel · monitor 0 (anchor, no seam)', monitor: m0, bezel: 50, expected: { x: 0, y: 0 } },
    { name: '50px bezel · monitor 1 (one seam)', monitor: m1, bezel: 50, expected: { x: 1970, y: 0 } },
    { name: '50px bezel · monitor 2 (two seams)', monitor: m2, bezel: 50, expected: { x: 3940, y: 0 } },
  ])('$name', ({ monitor, bezel, expected }) => {
    expect(monitorWorldOffset(monitor, anchor, bezel, ltr)).toEqual(expected);
  });

  it('two monitors left-to-right: offset is (width) without bezel, (width+bezel) with', () => {
    const [a, b] = [mon(0, 0), mon(1920, 0)];
    const group = [a, b];
    const anc = pickAnchor(group);
    expect(monitorWorldOffset(b, anc, 0, group)).toEqual({ x: 1920, y: 0 });
    expect(monitorWorldOffset(b, anc, 50, group)).toEqual({ x: 1970, y: 0 });
  });

  it('single monitor is its own anchor → zero offset', () => {
    const only = mon(0, 0);
    expect(monitorWorldOffset(only, only, 50, [only])).toEqual({ x: 0, y: 0 });
  });

  it('vertical stack: a monitor placed ABOVE has negative y, no bezel on x', () => {
    // Two monitors stacked: one at y=0, one above it at y=-1080. Anchor (leftmost,
    // tie-break topmost) is the TOP one. The bottom monitor's offset y = +1080.
    const top = mon(0, -1080);
    const bottom = mon(0, 0);
    const group = [top, bottom];
    const anc = pickAnchor(group);
    expect({ x: anc.x, y: anc.y }).toEqual({ x: 0, y: -1080 });
    // No horizontal seam (same x) → x offset stays 0 even with bezel on.
    expect(monitorWorldOffset(bottom, anc, 50, group)).toEqual({ x: 0, y: 1080 });
    expect(monitorWorldOffset(top, anc, 50, group)).toEqual({ x: 0, y: 0 });
  });

  it('monitor above-and-right: y from vertical, x from horizontal seam', () => {
    // anchor at (0,0); second monitor up-and-to-the-right at (1920, -1080).
    const a = mon(0, 0);
    const b = mon(1920, -1080);
    const group = [a, b];
    const anc = pickAnchor(group);
    expect(monitorWorldOffset(b, anc, 0, group)).toEqual({ x: 1920, y: -1080 });
    expect(monitorWorldOffset(b, anc, 50, group)).toEqual({ x: 1970, y: -1080 });
  });

  it('negative virtual-desktop coords: a monitor LEFT of primary anchors the group', () => {
    // Primary at x=0; a monitor to its left at x=-1920 → that one is the anchor.
    const left = mon(-1920, 0);
    const primary = mon(0, 0);
    const group = [primary, left];
    const anc = pickAnchor(group);
    expect(anc.x).toBe(-1920);
    // primary is now one seam to the right of the anchor.
    expect(monitorWorldOffset(left, anc, 0, group)).toEqual({ x: 0, y: 0 });
    expect(monitorWorldOffset(primary, anc, 0, group)).toEqual({ x: 1920, y: 0 });
    expect(monitorWorldOffset(primary, anc, 50, group)).toEqual({ x: 1970, y: 0 });
  });
});

// ── world ↔ screen round-trips ──────────────────────────────────────────────

describe('worldToScreen / screenToWorld', () => {
  it('explicit hand-computed forward transform', () => {
    // world (200,100); pan (50,10) zoom 2; offset (1920,0); scaleFactor 2.
    //   sx = ((200−50)*2 + 1920) / 2 = (300 + 1920)/2 = 2220/2 = 1110
    //   sy = ((100−10)*2 + 0)    / 2 = (180)/2          = 90
    const t: ScreenTransform = {
      camera: { panX: 50, panY: 10, zoom: 2 },
      scaleFactor: 2,
      physicalOffset: { x: 1920, y: 0 },
    };
    expect(worldToScreen({ x: 200, y: 100 }, t)).toEqual({ x: 1110, y: 90 });
  });

  it('identity transform (zoom 1, scale 1, no pan/offset) is a no-op', () => {
    const t: ScreenTransform = {
      camera: { panX: 0, panY: 0, zoom: 1 },
      scaleFactor: 1,
      physicalOffset: { x: 0, y: 0 },
    };
    const p: Point = { x: 123.5, y: -42 };
    expect(worldToScreen(p, t)).toEqual(p);
    expect(screenToWorld(p, t)).toEqual(p);
  });

  // Exhaustive round-trip matrix: zoom != 1, scaleFactor in {1,1.5,2}, non-zero
  // pan and non-zero physicalOffset, and negative coordinates.
  const cameras: Camera[] = [
    { panX: 0, panY: 0, zoom: 1 },
    { panX: 50, panY: -30, zoom: 2 },
    { panX: -120, panY: 75, zoom: 0.5 },
    { panX: 333.25, panY: -12.5, zoom: 1.5 },
  ];
  const scaleFactors = [1, 1.5, 2];
  const offsets: Point[] = [
    { x: 0, y: 0 },
    { x: 1920, y: 0 },
    { x: 1970, y: -1080 },
    { x: -1920, y: 540 },
  ];
  const worldPoints: Point[] = [
    { x: 0, y: 0 },
    { x: 400, y: 250 },
    { x: -777.5, y: 333.25 },
    { x: 12345.6, y: -9876.5 },
  ];

  for (const camera of cameras) {
    for (const scaleFactor of scaleFactors) {
      for (const physicalOffset of offsets) {
        const t: ScreenTransform = { camera, scaleFactor, physicalOffset };
        for (const world of worldPoints) {
          it(`round-trips world ${JSON.stringify(world)} @ zoom=${camera.zoom} scale=${scaleFactor} off=${JSON.stringify(physicalOffset)}`, () => {
            const screen = worldToScreen(world, t);
            const back = screenToWorld(screen, t);
            expect(back.x).toBeCloseTo(world.x, 9);
            expect(back.y).toBeCloseTo(world.y, 9);
            // and the reverse direction is an inverse too.
            const world2 = screenToWorld(screen, t);
            expect(worldToScreen(world2, t).x).toBeCloseTo(screen.x, 9);
            expect(worldToScreen(world2, t).y).toBeCloseTo(screen.y, 9);
          });
        }
      }
    }
  }

  it('mixed DPI: same world point lands at different device pixels per monitor', () => {
    const camera: Camera = { panX: 0, panY: 0, zoom: 1 };
    const world: Point = { x: 100, y: 100 };
    // scale 1 → (100,100); scale 2 → (50,50); scale 1.5 → (~66.67, ~66.67)
    expect(worldToScreen(world, { camera, scaleFactor: 1, physicalOffset: { x: 0, y: 0 } })).toEqual({ x: 100, y: 100 });
    expect(worldToScreen(world, { camera, scaleFactor: 2, physicalOffset: { x: 0, y: 0 } })).toEqual({ x: 50, y: 50 });
    const s15 = worldToScreen(world, { camera, scaleFactor: 1.5, physicalOffset: { x: 0, y: 0 } });
    expect(s15.x).toBeCloseTo(66.6667, 4);
    expect(s15.y).toBeCloseTo(66.6667, 4);
  });
});

// ── groupByCanvas: grouping, anchors, offsets, live reassignment ────────────

describe('groupByCanvas', () => {
  it('1 monitor → 1 canvas, anchor is the monitor, zero offset', () => {
    const groups = groupByCanvas([display('A', 'c1', mon(0, 0))], 50);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.canvasId).toBe('c1');
    expect(groups[0]?.monitors).toHaveLength(1);
    expect(groups[0]?.monitors[0]?.worldOffset).toEqual({ x: 0, y: 0 });
    expect(groups[0]?.anchor).toEqual(mon(0, 0));
  });

  it('2 monitors on one canvas, left-to-right, 50px bezel', () => {
    const displays: DisplayInput[] = [
      display('A', 'c1', mon(0, 0)),
      display('B', 'c1', mon(1920, 0)),
    ];
    const [g] = groupByCanvas(displays, 50);
    expect(g?.monitors.map((m) => m.worldOffset)).toEqual([
      { x: 0, y: 0 },
      { x: 1970, y: 0 },
    ]);
  });

  it('3 monitors on one canvas, left-to-right — gapless vs 50px bezel', () => {
    const displays: DisplayInput[] = [
      display('A', 'c1', mon(0, 0)),
      display('B', 'c1', mon(1920, 0)),
      display('C', 'c1', mon(3840, 0)),
    ];
    expect(groupByCanvas(displays, 0)[0]?.monitors.map((m) => m.worldOffset)).toEqual([
      { x: 0, y: 0 },
      { x: 1920, y: 0 },
      { x: 3840, y: 0 },
    ]);
    expect(groupByCanvas(displays, 50)[0]?.monitors.map((m) => m.worldOffset)).toEqual([
      { x: 0, y: 0 },
      { x: 1970, y: 0 },
      { x: 3940, y: 0 },
    ]);
  });

  it('mixed DPI carried through per monitor (1.0 / 1.5 / 2.0)', () => {
    const displays: DisplayInput[] = [
      display('A', 'c1', mon(0, 0), 1),
      display('B', 'c1', mon(1920, 0), 1.5),
      display('C', 'c1', mon(3840, 0), 2),
    ];
    const [g] = groupByCanvas(displays, 0);
    expect(g?.monitors.map((m) => ({ id: m.id, scaleFactor: m.scaleFactor }))).toEqual([
      { id: 'A', scaleFactor: 1 },
      { id: 'B', scaleFactor: 1.5 },
      { id: 'C', scaleFactor: 2 },
    ]);
  });

  it('a monitor placed ABOVE another on the same canvas (vertical offset)', () => {
    const displays: DisplayInput[] = [
      display('TOP', 'c1', mon(0, -1080)),
      display('BOT', 'c1', mon(0, 0)),
    ];
    const [g] = groupByCanvas(displays, 50);
    // anchor is the TOP one (tie x=0, smaller y).
    expect(g?.anchor.y).toBe(-1080);
    expect(g?.monitors.find((m) => m.id === 'BOT')?.worldOffset).toEqual({ x: 0, y: 1080 });
    expect(g?.monitors.find((m) => m.id === 'TOP')?.worldOffset).toEqual({ x: 0, y: 0 });
  });

  it('negative virtual-desktop coords: left monitor anchors the canvas', () => {
    const displays: DisplayInput[] = [
      display('PRIMARY', 'c1', mon(0, 0)),
      display('LEFT', 'c1', mon(-1920, 0)),
    ];
    const [g] = groupByCanvas(displays, 0);
    expect(g?.anchor.x).toBe(-1920);
    expect(g?.monitors.find((m) => m.id === 'LEFT')?.worldOffset).toEqual({ x: 0, y: 0 });
    expect(g?.monitors.find((m) => m.id === 'PRIMARY')?.worldOffset).toEqual({ x: 1920, y: 0 });
  });

  it('two canvases stay independent, each with its own anchor + offsets', () => {
    const displays: DisplayInput[] = [
      display('A', 'c1', mon(0, 0)),
      display('B', 'c1', mon(1920, 0)),
      display('C', 'c2', mon(3840, 0)),
    ];
    const groups = groupByCanvas(displays, 50);
    expect(groups.map((g) => g.canvasId)).toEqual(['c1', 'c2']);
    // c1: two monitors, second is one seam right.
    expect(groups[0]?.monitors.map((m) => m.worldOffset)).toEqual([
      { x: 0, y: 0 },
      { x: 1970, y: 0 },
    ]);
    // c2: a lone monitor → its own anchor, zero offset (3840 is irrelevant).
    expect(groups[1]?.monitors).toHaveLength(1);
    expect(groups[1]?.anchor.x).toBe(3840);
    expect(groups[1]?.monitors[0]?.worldOffset).toEqual({ x: 0, y: 0 });
  });

  it('preserves canvas-id insertion order and monitor order within a group', () => {
    const displays: DisplayInput[] = [
      display('A', 'c2', mon(0, 0)),
      display('B', 'c1', mon(1920, 0)),
      display('C', 'c2', mon(3840, 0)),
    ];
    const groups = groupByCanvas(displays, 0);
    expect(groups.map((g) => g.canvasId)).toEqual(['c2', 'c1']);
    expect(groups[0]?.monitors.map((m) => m.id)).toEqual(['A', 'C']);
  });

  it('live reassignment: moving a monitor between canvases recomputes groups/anchors/offsets', () => {
    // Initial: B and C share c1 (B anchors); A is alone on c2.
    const before: DisplayInput[] = [
      display('A', 'c2', mon(0, 0)),
      display('B', 'c1', mon(1920, 0)),
      display('C', 'c1', mon(3840, 0)),
    ];
    const g0 = groupByCanvas(before, 50);
    const c1Before = g0.find((g) => g.canvasId === 'c1');
    expect(c1Before?.anchor.x).toBe(1920); // B is leftmost of {B,C}
    expect(c1Before?.monitors.map((m) => m.worldOffset)).toEqual([
      { x: 0, y: 0 }, // B (anchor)
      { x: 1970, y: 0 }, // C (one seam right of B)
    ]);

    // Reassign A from c2 → c1. Now {A,B,C} share c1 and A (x=0) becomes anchor.
    const after: DisplayInput[] = before.map((d) =>
      d.id === 'A' ? { ...d, canvasId: 'c1' } : d,
    );
    const g1 = groupByCanvas(after, 50);
    expect(g1.map((g) => g.canvasId)).toEqual(['c1']); // c2 disappeared
    const c1After = g1[0];
    expect(c1After?.anchor.x).toBe(0); // anchor flips to A
    expect(c1After?.monitors.map((m) => ({ id: m.id, off: m.worldOffset }))).toEqual([
      { id: 'A', off: { x: 0, y: 0 } }, // anchor
      { id: 'B', off: { x: 1970, y: 0 } }, // one seam
      { id: 'C', off: { x: 3940, y: 0 } }, // two seams
    ]);
  });
});

// ── regression + coverage from the adversarial geometry review ───────────────

describe('monitorWorldOffset: distinct-seam bezel (stacked columns)', () => {
  it('two monitors stacked in the right column share ONE seam (not two)', () => {
    const a = mon(0, 0);
    const rTop = mon(1920, 0);
    const rBot = mon(1920, 1080);
    const group = [a, rTop, rBot];
    const anchor = pickAnchor(group);
    expect(monitorWorldOffset(rTop, anchor, 50, group)).toEqual({ x: 1970, y: 0 });
    expect(monitorWorldOffset(rBot, anchor, 50, group)).toEqual({ x: 1970, y: 1080 });
  });

  it('2×2 monitor wall: each right-column monitor is exactly one seam right', () => {
    const tl = mon(0, 0);
    const tr = mon(1920, 0);
    const bl = mon(0, 1080);
    const br = mon(1920, 1080);
    const group = [tl, tr, bl, br];
    const anchor = pickAnchor(group);
    expect(anchor).toEqual(tl);
    expect(monitorWorldOffset(tl, anchor, 50, group)).toEqual({ x: 0, y: 0 });
    expect(monitorWorldOffset(tr, anchor, 50, group)).toEqual({ x: 1970, y: 0 });
    expect(monitorWorldOffset(bl, anchor, 50, group)).toEqual({ x: 0, y: 1080 });
    expect(monitorWorldOffset(br, anchor, 50, group)).toEqual({ x: 1970, y: 1080 });
  });

  it('a far-right monitor behind a stacked middle column counts two seams', () => {
    const a = mon(0, 0);
    const mTop = mon(1920, 0);
    const mBot = mon(1920, 1080);
    const right = mon(3840, 0);
    const group = [a, mTop, mBot, right];
    const anchor = pickAnchor(group);
    expect(monitorWorldOffset(right, anchor, 50, group)).toEqual({ x: 3940, y: 0 });
    expect(monitorWorldOffset(mTop, anchor, 50, group)).toEqual({ x: 1970, y: 0 });
  });

  it('groupByCanvas end-to-end on a 2×2 wall (no double-counted bezel)', () => {
    const displays: DisplayInput[] = [
      display('TL', 'c1', mon(0, 0)),
      display('TR', 'c1', mon(1920, 0)),
      display('BL', 'c1', mon(0, 1080)),
      display('BR', 'c1', mon(1920, 1080)),
    ];
    const [g] = groupByCanvas(displays, 50);
    const byId = Object.fromEntries((g?.monitors ?? []).map((m) => [m.id, m.worldOffset]));
    expect(byId).toEqual({
      TL: { x: 0, y: 0 },
      TR: { x: 1970, y: 0 },
      BL: { x: 0, y: 1080 },
      BR: { x: 1970, y: 1080 },
    });
  });

  it('three monitors all left of primary accumulate distinct seams', () => {
    const far = mon(-3840, 0);
    const mid = mon(-1920, 0);
    const primary = mon(0, 0);
    const group = [far, mid, primary];
    const anchor = pickAnchor(group);
    expect(anchor.x).toBe(-3840);
    expect(monitorWorldOffset(mid, anchor, 50, group)).toEqual({ x: 1970, y: 0 });
    expect(monitorWorldOffset(primary, anchor, 50, group)).toEqual({ x: 3940, y: 0 });
  });

  it('unequal-width monitors: bezel counts seams, spacing follows real x', () => {
    const c0 = mon(0, 0);
    const c1 = mon(1920, 0, 1, 1280, 1080);
    const c2 = mon(3200, 0);
    const group = [c0, c1, c2];
    const anchor = pickAnchor(group);
    expect(monitorWorldOffset(c2, anchor, 50, group)).toEqual({ x: 3300, y: 0 });
  });

  it('default 3-arg call (no group) treats it as a single seam', () => {
    expect(monitorWorldOffset(mon(1920, 0), mon(0, 0), 50)).toEqual({ x: 1970, y: 0 });
    expect(monitorWorldOffset(mon(1920, 0), mon(0, 0), 0)).toEqual({ x: 1920, y: 0 });
  });
});

describe('screenToWorld: direct (hand-computed inverse)', () => {
  it('inverts the forward example exactly', () => {
    const t: ScreenTransform = {
      camera: { panX: 50, panY: 10, zoom: 2 },
      scaleFactor: 2,
      physicalOffset: { x: 1920, y: 0 },
    };
    expect(screenToWorld({ x: 1110, y: 90 }, t)).toEqual({ x: 200, y: 100 });
  });

  it('zoom=0 is invalid input → non-finite (callers must keep zoom > 0)', () => {
    const t: ScreenTransform = {
      camera: { panX: 0, panY: 0, zoom: 0 },
      scaleFactor: 1,
      physicalOffset: { x: 0, y: 0 },
    };
    expect(Number.isFinite(screenToWorld({ x: 5, y: 5 }, t).x)).toBe(false);
  });
});

describe('worldContainerTransform / screenToWorldPoint (render transform)', () => {
  it('maps world → screen and back for a lone monitor (no offset)', () => {
    const camera = { panX: 100, panY: 50, zoom: 2 };
    const t = worldContainerTransform(camera);
    const world = { x: 300, y: 200 };
    const screen = { x: world.x * t.scale + t.translateX, y: world.y * t.scale + t.translateY };
    // (300-100)*2 = 400 ; (200-50)*2 = 300
    expect(screen).toEqual({ x: 400, y: 300 });
    expect(screenToWorldPoint(screen, camera)).toEqual(world);
  });

  it('offsets monitors so a seam node is the right edge of one window and the left edge of the next', () => {
    const camera = { panX: 0, panY: 0, zoom: 1 };
    const a = worldContainerTransform(camera, { x: 0, y: 0 });
    const b = worldContainerTransform(camera, { x: 1920, y: 0 });
    const seam = 1920; // a node whose left edge sits at the A|B boundary
    expect(seam * a.scale + a.translateX).toBe(1920); // right edge of A's 1920-wide viewport
    expect(seam * b.scale + b.translateX).toBe(0); // left edge of B
  });

  it('hides the seam strip behind a 50px mosaic bezel in both windows', () => {
    const camera = { panX: 0, panY: 0, zoom: 1 };
    const b = worldContainerTransform(camera, { x: 1970, y: 0 }); // offset incl. 50px bezel
    expect(1920 * b.scale + b.translateX).toBe(-50); // A's right-edge world is 50px off-screen in B
    expect(1970 * b.scale + b.translateX).toBe(0); // B starts past the bezel gap
  });

  it('keeps monitors contiguous when zoomed out (offset is fixed screen px, not scaled by zoom)', () => {
    const camera = { panX: 0, panY: 0, zoom: 0.5 };
    const a = worldContainerTransform(camera, { x: 0, y: 0 });
    const b = worldContainerTransform(camera, { x: 1920, y: 0 });
    // At zoom 0.5 monitor A (1920px wide) shows world [0, 3840]; B begins exactly where A ends.
    const seam = 3840;
    expect(seam * a.scale + a.translateX).toBe(1920); // right edge of A's viewport
    expect(seam * b.scale + b.translateX).toBe(0); // left edge of B — contiguous, NOT overlapping
  });

  it('screenToWorldPoint inverts the offset transform at zoom != 1', () => {
    const camera = { panX: 10, panY: 5, zoom: 0.5 };
    const offset = { x: 1920, y: 0 };
    const world = { x: 1000, y: 200 };
    const t = worldContainerTransform(camera, offset);
    const screen = { x: world.x * t.scale + t.translateX, y: world.y * t.scale + t.translateY };
    expect(screenToWorldPoint(screen, camera, offset)).toEqual(world);
  });
});
