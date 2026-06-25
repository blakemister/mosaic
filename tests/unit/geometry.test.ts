import { describe, it, expect } from 'vitest';
import {
  pickAnchor,
  monitorWorldOffset,
  worldContainerTransform,
  screenToWorldPoint,
  groupByCanvas,
  layoutMonitors,
  fitNodeCamera,
  fitWorldRects,
  clampMenuAnchor,
} from '../../src/shared/geometry';
import type { Bounds, DisplayInput, FitNodeOpts, NodeRect, WorldRect } from '../../src/shared/geometry';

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

  it('two canvases share one stable global frame; each keeps its real offsets', () => {
    const displays: DisplayInput[] = [
      display('A', 'c1', mon(0, 0)),
      display('B', 'c1', mon(1920, 0)),
      display('C', 'c2', mon(3840, 0)),
    ];
    const groups = groupByCanvas(displays, 50);
    expect(groups.map((g) => g.canvasId)).toEqual(['c1', 'c2']);
    // All offsets sit in one global frame anchored at the leftmost monitor (A),
    // so a monitor's offset is its physical position regardless of its canvas.
    expect(groups[0]?.monitors.map((m) => m.worldOffset)).toEqual([
      { x: 0, y: 0 },
      { x: 1970, y: 0 },
    ]);
    // c2's lone monitor keeps its real offset (two seams right of A), NOT zero —
    // that's what makes its view stay put when monitors join or leave c2.
    expect(groups[1]?.monitors).toHaveLength(1);
    expect(groups[1]?.anchor.x).toBe(0); // the shared global anchor (A)
    expect(groups[1]?.monitors[0]?.worldOffset).toEqual({ x: 3940, y: 0 });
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

  it('reassigning one monitor leaves the OTHERS on the old canvas exactly where they were', () => {
    // Blake's scenario: all three monitors on c1. Pull one off to c2; the two
    // that stay on c1 must NOT move. World offsets live in a stable global frame
    // (anchored over all present monitors), so they depend only on a monitor's
    // own physical position — never on which canvas it currently shares.
    const all: DisplayInput[] = [
      display('A', 'c1', mon(0, 0)),
      display('B', 'c1', mon(1920, 0)),
      display('C', 'c1', mon(3840, 0)),
    ];
    const offsetsOf = (groups: ReturnType<typeof groupByCanvas>, canvasId: string) =>
      Object.fromEntries(
        (groups.find((g) => g.canvasId === canvasId)?.monitors ?? []).map((m) => [m.id, m.worldOffset]),
      );

    const shared = offsetsOf(groupByCanvas(all, 50), 'c1');
    expect(shared).toEqual({ A: { x: 0, y: 0 }, B: { x: 1970, y: 0 }, C: { x: 3940, y: 0 } });

    // Move C → c2. A and B stay on c1 and keep their exact offsets (no jump).
    const split = all.map((d) => (d.id === 'C' ? { ...d, canvasId: 'c2' } : d));
    const afterSplit = offsetsOf(groupByCanvas(split, 50), 'c1');
    expect(afterSplit.A).toEqual(shared.A);
    expect(afterSplit.B).toEqual(shared.B);

    // Move C back → c1. The whole layout is identical to before it left.
    expect(offsetsOf(groupByCanvas(all, 50), 'c1')).toEqual(shared);
  });

  it('mixed DPI: a 125% monitor contributes its PHYSICAL width to later offsets', () => {
    // Blake's rig: left 1920@100%, middle 1536 DIP @125% (= 1920 physical px),
    // right 1920@100%, in a row. The middle monitor must push the right one out by
    // its PHYSICAL width (1920), not its DIP width (1536), or content past it drifts.
    const displays: DisplayInput[] = [
      display('L', 'c1', { x: -1920, y: 0, width: 1920, height: 1080 }, 1),
      display('M', 'c1', { x: 0, y: 0, width: 1536, height: 960 }, 1.25),
      display('R', 'c1', { x: 1536, y: 0, width: 1920, height: 1080 }, 1),
    ];
    const off = Object.fromEntries(
      (groupByCanvas(displays, 0)[0]?.monitors ?? []).map((m) => [m.id, m.worldOffset]),
    );
    expect(off.L).toEqual({ x: 0, y: 0 }); // anchor
    expect(off.M).toEqual({ x: 1920, y: 0 }); // L's physical width
    expect(off.R).toEqual({ x: 3840, y: 0 }); // L(1920) + M physical(1536 × 1.25 = 1920)
  });

  it('2D stacked mixed-DPI: a 125% monitor above a 100% row keeps the row consistent', () => {
    // Blake's "what if I stack one on top" layout: the 125% monitor sits ABOVE a
    // bottom row of two 100% monitors. The bottom two must land on the same line
    // (same y offset) and the top one must not capture the row's horizontal scale.
    const displays: DisplayInput[] = [
      display('TOP', 'c1', { x: 0, y: -960, width: 1536, height: 960 }, 1.25), // 1920×1200 physical
      display('BL', 'c1', { x: 0, y: 0, width: 1920, height: 1080 }, 1),
      display('BR', 'c1', { x: 1920, y: 0, width: 1920, height: 1080 }, 1),
    ];
    const off = Object.fromEntries(
      (groupByCanvas(displays, 0)[0]?.monitors ?? []).map((m) => [m.id, m.worldOffset]),
    );
    expect(off.TOP).toEqual({ x: 0, y: 0 }); // anchor (leftmost, topmost)
    expect(off.BL).toEqual({ x: 0, y: 1200 }); // directly below TOP (its 1200px physical height)
    expect(off.BR).toEqual({ x: 1920, y: 1200 }); // right of BL, SAME row line as BL (not 960)
  });

  it('pulling the LEFTMOST monitor off a canvas does not shift the rest', () => {
    // The hardest case for the old group-anchor model: removing the anchor used
    // to flip every remaining offset. In the global frame, B and C are pinned.
    const all: DisplayInput[] = [
      display('A', 'c1', mon(0, 0)),
      display('B', 'c1', mon(1920, 0)),
      display('C', 'c1', mon(3840, 0)),
    ];
    const before = groupByCanvas(all, 50).find((g) => g.canvasId === 'c1');
    const bBefore = before?.monitors.find((m) => m.id === 'B')?.worldOffset;
    const cBefore = before?.monitors.find((m) => m.id === 'C')?.worldOffset;

    const moved = all.map((d) => (d.id === 'A' ? { ...d, canvasId: 'c2' } : d));
    const after = groupByCanvas(moved, 50).find((g) => g.canvasId === 'c1');
    expect(after?.monitors.find((m) => m.id === 'B')?.worldOffset).toEqual(bBefore);
    expect(after?.monitors.find((m) => m.id === 'C')?.worldOffset).toEqual(cBefore);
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

  it('irregular L-shape: a seam column in a DIFFERENT row is not counted for the target', () => {
    // A top row [A | B] plus a lone bottom-right monitor T. The intermediate
    // column (B's left edge at x=1920) lives only in the top row, so T — in the
    // bottom row — must not gain a bezel for a seam it doesn't sit behind. Only
    // T's own seam counts (1 × 50 → x 3890); the old x-only count added B's too
    // (2 × 50 → 3940), disagreeing with physicalSpan's row-restricted tie-break.
    const a = mon(0, 0); // anchor, top-left
    const b = mon(1920, 0); // top row, middle
    const t = mon(3840, 1080); // bottom row, far right
    expect(monitorWorldOffset(t, a, 50, [a, b, t])).toEqual({ x: 3890, y: 1080 });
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

  it('mixed-DPI seam: content stays continuous AND the same physical size across a DPI boundary', () => {
    const camera = { panX: 0, panY: 0, zoom: 1 };
    // Middle monitor 125% at physical offset 1920; right monitor 100% at 3840 (bezel 0).
    const M = worldContainerTransform(camera, { x: 1920, y: 0 }, 1.25);
    const R = worldContainerTransform(camera, { x: 3840, y: 0 }, 1);
    // M is 1536 CSS px wide; the world point at its right edge is W = 3840.
    const seam = 3840;
    expect(seam * M.scale + M.translateX).toBeCloseTo(1536, 6); // M's right CSS edge
    expect(seam * R.scale + R.translateX).toBeCloseTo(0, 6); // == R's left CSS edge — contiguous
    // Same PHYSICAL size: a 100-world-px span is 100 physical px on both monitors.
    expect(100 * M.scale * 1.25).toBeCloseTo(100, 6); // 80 CSS px × 125% = 100 physical
    expect(100 * R.scale * 1).toBeCloseTo(100, 6); // 100 CSS px × 100% = 100 physical
  });

  it('screenToWorldPoint inverts the scaled (mixed-DPI) transform', () => {
    const camera = { panX: 7, panY: 3, zoom: 0.5 };
    const offset = { x: 1920, y: 100 };
    const sf = 1.25;
    const world = { x: 1000, y: 200 };
    const tt = worldContainerTransform(camera, offset, sf);
    const screen = { x: world.x * tt.scale + tt.translateX, y: world.y * tt.scale + tt.translateY };
    const back = screenToWorldPoint(screen, camera, offset, sf);
    expect(back.x).toBeCloseTo(world.x, 6);
    expect(back.y).toBeCloseTo(world.y, 6);
  });

  it('absolute forward transform with zoom≠1 AND scaleFactor≠1 AND offset≠0 (the zoom-bug guard)', () => {
    // All of pan, zoom, scaleFactor, and offset non-identity at once, asserted as
    // hand-computed ABSOLUTES — not a round-trip, which would cancel a shared
    // error (lessons #1). A regression that (re)scaled the physical offset by zoom
    // would change translateX and fail here, the exact bug the round-trips missed.
    const offset = { x: 1920, y: 0 };
    const sf = 1.25;

    const t2 = worldContainerTransform({ panX: 40, panY: 20, zoom: 2 }, offset, sf);
    expect(t2.scale).toBeCloseTo(1.6, 9); // 2 / 1.25
    expect(t2.translateX).toBeCloseTo(-1600, 9); // (−40·2 − 1920) / 1.25
    expect(1000 * t2.scale + t2.translateX).toBeCloseTo(0, 9); // world 1000 → CSS 0

    const tHalf = worldContainerTransform({ panX: 40, panY: 20, zoom: 0.5 }, offset, sf);
    expect(tHalf.scale).toBeCloseTo(0.4, 9); // 0.5 / 1.25
    expect(tHalf.translateX).toBeCloseTo(-1552, 9); // (−40·0.5 − 1920) / 1.25
    expect(1000 * tHalf.scale + tHalf.translateX).toBeCloseTo(-1152, 9); // 400 − 1552
  });

  it('cross-monitor drag hand-off: world under the cursor is continuous across a seam (bar the bezel)', () => {
    // The grab offset is world-space, so as the cursor crosses from monitor A
    // (offset 0) to B (offset incl. 50px bezel), whichever window owns the cursor
    // resolves the SAME world point under it — only the hidden bezel strip is
    // skipped. This is what keeps a dragged node pinned under the cursor across
    // monitors instead of drifting away.
    const camera = { panX: 0, panY: 0, zoom: 1 };
    const offA = { x: 0, y: 0 };
    const offB = { x: 1970, y: 0 }; // 1920 + 50 bezel
    // Cursor at the physical seam: A's right edge (screen 1920) == B's left edge (screen 0).
    const worldFromA = screenToWorldPoint({ x: 1920, y: 300 }, camera, offA);
    const worldFromB = screenToWorldPoint({ x: 0, y: 300 }, camera, offB);
    expect(worldFromA).toEqual({ x: 1920, y: 300 });
    expect(worldFromB).toEqual({ x: 1970, y: 300 });
    expect(worldFromB.x - worldFromA.x).toBe(50); // exactly the bezel, nothing more
    expect(worldFromB.y).toBe(worldFromA.y); // no vertical drift across the seam
  });
});

// ── fitNodeCamera (F2 focal zoom) ───────────────────────────────────────────

describe('fitNodeCamera', () => {
  // The seeded terminal size today (CanvasView NODE_W/NODE_H); world is physical px.
  const NODE_W = 800;
  const NODE_H = 480;
  const BAR_H = 36; // the AppBar overlay along the top (theme.ts)
  const node = (x: number, y: number, width = NODE_W, height = NODE_H): NodeRect => ({ x, y, width, height });
  // A standard fit: bar inset, no margin (so the binding axis fills exactly), the
  // real clamp. physicalOffset/scaleFactor are overridden per case.
  const opts = (over: Partial<FitNodeOpts> = {}): FitNodeOpts => ({
    topInset: BAR_H,
    margin: 0,
    minZoom: 0.1,
    maxZoom: 8,
    physicalOffset: { x: 0, y: 0 },
    scaleFactor: 1,
    ...over,
  });

  it('zoom fits the binding (smaller-fit) dimension to the available viewport — F2-A1', () => {
    // 1920×1080 window, 36px bar → avail 1920×1044 physical px (sf 1, margin 0).
    // width fit = 1920/800 = 2.4 ; height fit = 1044/480 = 2.175 → height binds.
    const cam = fitNodeCamera(node(0, 0), { width: 1920, height: 1080 }, opts());
    expect(cam.zoom).toBeCloseTo(1044 / 480, 9); // 2.175 — never the looser 2.4
  });

  it('clamps a giant node to MIN_ZOOM 0.1 (never below) — F2-A1', () => {
    // A node far larger than the viewport would want zoom ≪ 0.1; it clamps to 0.1.
    const cam = fitNodeCamera(node(0, 0, 100_000, 100_000), { width: 1920, height: 1080 }, opts());
    expect(cam.zoom).toBe(0.1);
  });

  it('clamps a tiny node to MAX_ZOOM 8 (never above) — F2-A1', () => {
    // A 1×1 node would want an enormous zoom; it clamps to the 8 cap.
    const cam = fitNodeCamera(node(0, 0, 1, 1), { width: 1920, height: 1080 }, opts());
    expect(cam.zoom).toBe(8);
  });

  it('honors the margin (fits to 1/(1+margin) of the available box)', () => {
    const m = 0.25;
    const cam = fitNodeCamera(node(0, 0), { width: 1920, height: 1080 }, opts({ margin: m }));
    // height still binds: 1044 / (480 · 1.25) = 1.74.
    expect(cam.zoom).toBeCloseTo(1044 / (480 * (1 + m)), 9);
  });

  // The LOAD-BEARING test (F2-A2): the result camera must place the node's world
  // center at the center of the AVAILABLE viewport. Asserted by feeding the camera
  // back through screenToWorldPoint at the available-viewport center pixel and
  // checking it lands on the node center — over scaleFactor ∈ {1, 1.25} and
  // physicalOffset ∈ {0, 1920}, with zoom ≠ 1. Per lessons #1 a round-trip alone
  // can hide a shared error, so the absolute-camera case below pins it too.
  it.each([
    { sf: 1, off: 0 },
    { sf: 1, off: 1920 },
    { sf: 1.25, off: 0 },
    { sf: 1.25, off: 1920 },
  ])('centers the node in the available viewport (sf=$sf, offset=$off) — F2-A2', ({ sf, off }) => {
    const n = node(1000, 600); // non-origin node so panX/panY are both non-trivial
    const viewport = { width: 1600, height: 900 };
    const physicalOffset = { x: off, y: off };
    const cam = fitNodeCamera(n, viewport, opts({ scaleFactor: sf, physicalOffset }));
    expect(cam.zoom).not.toBe(1); // a real fit, not the identity zoom

    // The available-viewport center in CSS px: window center horizontally; the
    // center of the region BELOW the 36px bar vertically.
    const centerCss = { x: viewport.width / 2, y: BAR_H + (viewport.height - BAR_H) / 2 };
    const world = screenToWorldPoint(centerCss, cam, physicalOffset, sf);
    expect(world.x).toBeCloseTo(n.x + n.width / 2, 6); // 1400
    expect(world.y).toBeCloseTo(n.y + n.height / 2, 6); // 840
  });

  it('absolute camera with zoom≠1 AND scaleFactor≠1 AND offset≠0 (the fit-bug guard) — F2-A2', () => {
    // All of node position, scaleFactor, and physicalOffset non-identity at once,
    // asserted as hand-computed ABSOLUTES (not a round-trip, which could cancel a
    // shared error). margin 0; sf 1.25; offset {1920, 240}.
    const n = node(2000, 1000); // 800×480
    const viewport = { width: 1600, height: 1000 };
    const sf = 1.25;
    const physicalOffset = { x: 1920, y: 240 };
    const cam = fitNodeCamera(n, viewport, opts({ scaleFactor: sf, physicalOffset }));

    // avail = 1600·1.25 = 2000 wide, (1000−36)·1.25 = 1205 tall.
    // zoom = min(2000/800, 1205/480) = min(2.5, 2.510416…) = 2.5 (width binds, clamp 0.1..8).
    expect(cam.zoom).toBeCloseTo(2.5, 9);
    // centerCssX = 800 ; panX = 2000 + 400 − (800·1.25 + 1920)/2.5 = 2400 − 1168 = 1232.
    expect(cam.panX).toBeCloseTo(1232, 6);
    // centerCssY = 36 + (1000−36)/2 = 36 + 482 = 518 ;
    // panY = 1000 + 240 − (518·1.25 + 240)/2.5 = 1240 − 355 = 885.
    expect(cam.panY).toBeCloseTo(885, 6);
  });

  it('the top inset pushes the node center BELOW the raw window center (panY differs)', () => {
    // Same node + window, only topInset differs. A larger inset shrinks the
    // available box and moves its vertical center down, so the fit panY changes —
    // the node sits below the bar region, not at the raw window center.
    const n = node(0, 0);
    const viewport = { width: 1920, height: 1080 };
    const withBar = fitNodeCamera(n, viewport, opts({ topInset: BAR_H }));
    const noBar = fitNodeCamera(n, viewport, opts({ topInset: 0 }));
    expect(withBar.panY).not.toBeCloseTo(noBar.panY, 3);
    // With no inset the binding axis would be height = 1080/480 = 2.25; with the
    // 36px bar it is 1044/480 = 2.175 — a smaller zoom, proving the inset is applied.
    expect(noBar.zoom).toBeCloseTo(1080 / 480, 9);
    expect(withBar.zoom).toBeCloseTo(1044 / 480, 9);
  });
});

describe('layoutMonitors (launch-screen map)', () => {
  it('returns nothing for no monitors', () => {
    expect(layoutMonitors([], { width: 100, height: 100 })).toEqual([]);
  });

  it('fits and centres a single monitor in the padded box, preserving aspect', () => {
    const [rect] = layoutMonitors(
      [{ id: 'a', bounds: { x: 0, y: 0, width: 1920, height: 1080 } }],
      { width: 640, height: 360 },
      20,
    );
    const scale = Math.min((640 - 40) / 1920, (360 - 40) / 1080); // limited by the tighter axis
    expect(rect?.width).toBeCloseTo(1920 * scale, 6);
    expect(rect?.height).toBeCloseTo(1080 * scale, 6);
    expect(rect?.left).toBeCloseTo((640 - 1920 * scale) / 2, 6); // centred
  });

  it('preserves the relative position of two side-by-side monitors', () => {
    const rects = layoutMonitors(
      [
        { id: 'a', bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
        { id: 'b', bounds: { x: 1920, y: 0, width: 1920, height: 1080 } },
      ],
      { width: 800, height: 400 },
      0,
    );
    const a = rects.find((r) => r.id === 'a');
    const b = rects.find((r) => r.id === 'b');
    expect(b?.left).toBeCloseTo((a?.left ?? 0) + (a?.width ?? 0), 6); // b sits immediately right of a
    expect(a?.top).toBeCloseTo(b?.top ?? 0, 6); // same row
  });
});

// ── fitWorldRects (F5 minimap projection) ────────────────────────────────────

describe('fitWorldRects', () => {
  /**
   * A monitor's WORLD outline in the PHYSICAL frame (F5-D6): width is DIP ×
   * scaleFactor, so a 1536-DIP monitor at 125% is 1920 physical px wide. Built
   * here so the scaleFactor is load-bearing in producing the fit inputs — exactly
   * how `minimapRects` derives them from `groupByCanvas`.
   */
  const physRect = (id: string, x: number, dipWidth: number, scaleFactor: number, dipHeight = 1080): WorldRect => ({
    id,
    x,
    y: 0,
    width: dipWidth * scaleFactor,
    height: dipHeight * scaleFactor,
  });

  it('empty input → degenerate scale 0; project returns a zero-size rect at the pad corner (guard parity)', () => {
    const fit = fitWorldRects([], { width: 180, height: 120 }, 6);
    expect(fit.scale).toBe(0);
    expect(fit.project({ id: 'x', x: 100, y: 200, width: 50, height: 40 })).toEqual({
      id: 'x',
      left: 6,
      top: 6,
      width: 0,
      height: 0,
    });
  });

  it('single rect: centered in the padded box with aspect preserved (sf=1, non-zero world origin)', () => {
    // A lone 1920×1080 monitor at world (1920, 0) — non-zero physicalOffset.
    const rect = physRect('A', 1920, 1920, 1); // 1920×1080 physical
    const box = { width: 180, height: 120 };
    const pad = 6;
    const fit = fitWorldRects([rect], box, pad);
    const scale = Math.min((180 - 12) / 1920, (120 - 12) / 1080); // height-bound here
    expect(fit.scale).toBeCloseTo(scale, 9);
    const p = fit.project(rect);
    // ABSOLUTE projected geometry (not a round-trip):
    expect(p.width).toBeCloseTo(1920 * scale, 9);
    expect(p.height).toBeCloseTo(1080 * scale, 9);
    // centered: left = (box.width − spanW·scale)/2; top = (box.height − spanH·scale)/2.
    expect(p.left).toBeCloseTo((180 - 1920 * scale) / 2, 9);
    expect(p.top).toBeCloseTo((120 - 1080 * scale) / 2, 9);
  });

  it('mixed-size world rects share ONE scale — a node and a monitor project with the identical factor (F5-AC1)', () => {
    // A big monitor outline + a small node marker. Both must use the same scale so
    // a node at world (x,y) and a monitor edge at the same world point coincide.
    const monitor = physRect('M', 0, 1536, 1.25); // 1920×1350 physical (1536/960 @125%)
    const node: WorldRect = { id: 'n', x: 400, y: 300, width: 800, height: 480 };
    const fit = fitWorldRects([monitor, node], { width: 180, height: 120 }, 6);

    // Derive each rect's effective scale from its projected width — they MUST match.
    const pm = fit.project(monitor);
    const pn = fit.project(node);
    expect(pm.width / monitor.width).toBeCloseTo(fit.scale, 9);
    expect(pn.width / node.width).toBeCloseTo(fit.scale, 9);
    expect(pm.width / monitor.width).toBeCloseTo(pn.width / node.width, 9); // no per-rect divergence
  });

  it('physical-frame correctness: an outline edge and a node both at world x=1920 land at the SAME map px (F5-AC2)', () => {
    // A 1920@100% (world x 0) + an M at 125% whose PHYSICAL width pushes the next
    // monitor's left edge to world x=1920 (1536 DIP × 1.25 = 1920). A node sits at
    // world x=1920 too. If the fit (wrongly) used DIP widths, M would be 1536 wide
    // and the node at 1920 would NOT line up with M's right edge. With the physical
    // frame they coincide. Asserted ABSOLUTELY with scaleFactor ∈ {1, 1.25}.
    const A = physRect('A', 0, 1920, 1); // [0, 1920]
    const M = physRect('M', 1920, 1536, 1.25); // [1920, 3840] physical (NOT 1536-wide)
    const node: WorldRect = { id: 'n', x: 1920, y: 0, width: 4, height: 4 };
    const fit = fitWorldRects([A, M, node], { width: 200, height: 140 }, 6);

    const pA = fit.project(A);
    const pM = fit.project(M);
    const pn = fit.project(node);

    // A's right edge, M's left edge, and the node's left edge are the SAME world x
    // (1920) → the SAME map px. A DIP-frame bug (M width 1536) would break this.
    expect(pA.left + pA.width).toBeCloseTo(pM.left, 6);
    expect(pn.left).toBeCloseTo(pM.left, 6);
    // M's physical width is 1920 (= A's), not 1536 — both project to equal widths.
    expect(pM.width).toBeCloseTo(pA.width, 6);
  });

  it('zero-span (all rects collapse to one point) does not divide by zero (|| 1 parity)', () => {
    const p: WorldRect = { id: 'p', x: 500, y: 500, width: 0, height: 0 };
    const fit = fitWorldRects([p, { ...p, id: 'q' }], { width: 180, height: 120 }, 6);
    expect(Number.isFinite(fit.scale)).toBe(true);
    const proj = fit.project(p);
    expect(Number.isFinite(proj.left)).toBe(true);
    expect(Number.isFinite(proj.top)).toBe(true);
    expect(proj.width).toBe(0);
    expect(proj.height).toBe(0);
  });

  it('viewport-in-frame: a viewport rect far from all node/monitor rects still projects fully inside the box (F5-AC6)', () => {
    // Monitor + node near the origin; a viewport panned far into empty space. The
    // union fit must keep the viewport entirely within the padded box.
    const monitor = physRect('A', 0, 1920, 1);
    const node: WorldRect = { id: 'n', x: 200, y: 200, width: 800, height: 480 };
    const viewport: WorldRect = { id: '__viewport', x: 50_000, y: -40_000, width: 1920, height: 1080 };
    const box = { width: 180, height: 120 };
    const pad = 6;
    const fit = fitWorldRects([monitor, node, viewport], box, pad);
    const vp = fit.project(viewport);
    // Fully inside the box (and within the padded interior on at least the binding
    // axis); never clipped or off-box.
    expect(vp.left).toBeGreaterThanOrEqual(-1e-6);
    expect(vp.top).toBeGreaterThanOrEqual(-1e-6);
    expect(vp.left + vp.width).toBeLessThanOrEqual(box.width + 1e-6);
    expect(vp.top + vp.height).toBeLessThanOrEqual(box.height + 1e-6);
  });

  it('absolute projection with a non-identity world origin AND mixed-DPI widths (scaleFactor 1 and 1.25, offset≠0)', () => {
    // Two monitors in a row, the second at 125%, both starting at a non-zero world
    // x (offset≠0). Hand-computed ABSOLUTE map px — a round-trip alone could hide a
    // wrong-but-invertible scale (lessons #1).
    const A = physRect('A', 1000, 1920, 1); // world [1000, 2920], h 1080
    const M = physRect('M', 2920, 1536, 1.25); // world [2920, 4840], h 1350
    const box = { width: 200, height: 140 };
    const pad = 6;
    const fit = fitWorldRects([A, M], box, pad);

    // span: x ∈ [1000, 4840] → 3840 wide ; y ∈ [0, 1350] → 1350 tall.
    const spanW = 3840;
    const spanH = 1350;
    const scale = Math.min((200 - 12) / spanW, (140 - 12) / spanH); // = min(0.0489.., 0.0948..) → width binds
    expect(fit.scale).toBeCloseTo(scale, 9);

    const offsetX = (200 - spanW * scale) / 2;
    const offsetY = (140 - spanH * scale) / 2;
    const pA = fit.project(A);
    expect(pA.left).toBeCloseTo(offsetX + (1000 - 1000) * scale, 9); // = offsetX (A is the min-x rect)
    expect(pA.top).toBeCloseTo(offsetY + (0 - 0) * scale, 9);
    expect(pA.width).toBeCloseTo(1920 * scale, 9);
    expect(pA.height).toBeCloseTo(1080 * scale, 9);

    const pM = fit.project(M);
    expect(pM.left).toBeCloseTo(offsetX + (2920 - 1000) * scale, 9); // 1920 world px right of A's left
    expect(pM.width).toBeCloseTo(1920 * scale, 9); // 1536 DIP × 1.25 = 1920 physical, == A's width
    expect(pM.height).toBeCloseTo(1350 * scale, 9); // 960 DIP × 1.25 = 1200? height here is 1080×1.25=1350
  });

  // ── unproject (F5 click-to-recenter inverse) ──────────────────────────────
  it('unproject inverts project for a point — round-trips off the identity surface (mixed-DPI widths, world origin≠0)', () => {
    const rects: WorldRect[] = [
      { id: 'A', x: 1000, y: 0, width: 1920, height: 1080 },
      { id: 'M', x: 2920, y: 0, width: 1920, height: 1350 }, // bbox x[1000,4840] y[0,1350]
    ];
    const fit = fitWorldRects(rects, { width: 200, height: 140 }, 6);
    // project(worldPoint) → unproject(thatMapPoint) must return the SAME world point.
    for (const w of [
      { x: 1000, y: 0 },
      { x: 4840, y: 1350 },
      { x: 2920, y: 675 },
      { x: 3000, y: 400 },
    ]) {
      const p = fit.project({ id: 'w', x: w.x, y: w.y, width: 0, height: 0 });
      const back = fit.unproject({ x: p.left, y: p.top });
      expect(back.x).toBeCloseTo(w.x, 6);
      expect(back.y).toBeCloseTo(w.y, 6);
    }
  });

  it('unproject maps the box center to the world-bbox center (absolute, not just a round-trip)', () => {
    const A: WorldRect = { id: 'A', x: 0, y: 0, width: 1920, height: 1080 };
    const box = { width: 180, height: 120 };
    const fit = fitWorldRects([A], box, 6);
    // The world bbox center projects to the box center, so unproject(box center) is it.
    const center = fit.unproject({ x: box.width / 2, y: box.height / 2 });
    expect(center.x).toBeCloseTo(960, 6); // (0 + 1920) / 2
    expect(center.y).toBeCloseTo(540, 6); // (0 + 1080) / 2
  });

  it('unproject on a degenerate empty frame returns the origin (no divide-by-zero)', () => {
    const fit = fitWorldRects([], { width: 180, height: 120 }, 6);
    expect(fit.unproject({ x: 50, y: 50 })).toEqual({ x: 0, y: 0 });
  });
});

// ── clampMenuAnchor (F7 add-menu anchor) ─────────────────────────────────────

describe('clampMenuAnchor (F7-3)', () => {
  // The real F7 knobs: 8px gutter, BAR_H=36 top inset. The menu box is the v1
  // MENU_W×MENU_H (222×96) unless a case overrides it.
  const GUTTER = 8;
  const BAR_H = 36;
  const opts = { gutter: GUTTER, topInset: BAR_H };
  const MENU = { width: 222, height: 96 };
  const VIEW = { width: 1600, height: 900 };

  it('passes a cursor comfortably inside the box through unchanged', () => {
    // 600/400 is well within [8, 1600−222−8]=[8,1370] × [44, 900−96−8]=[44,796].
    expect(clampMenuAnchor({ x: 600, y: 400 }, VIEW, MENU, opts)).toEqual({ x: 600, y: 400 });
  });

  it('nudges a right-edge cursor in by exactly viewportW − menuW − gutter (F7-3)', () => {
    // Cursor past the right limit → pinned to 1600 − 222 − 8 = 1370.
    const a = clampMenuAnchor({ x: 1590, y: 400 }, VIEW, MENU, opts);
    expect(a.x).toBe(1600 - 222 - 8); // 1370 — panel's right edge = 1370+222 = 1592 < 1600−8
    expect(a.x + MENU.width).toBeLessThanOrEqual(VIEW.width - GUTTER);
  });

  it('nudges a bottom-edge cursor up by exactly viewportH − menuH − gutter (F7-3)', () => {
    const a = clampMenuAnchor({ x: 600, y: 895 }, VIEW, MENU, opts);
    expect(a.y).toBe(900 - 96 - 8); // 796
    expect(a.y + MENU.height).toBeLessThanOrEqual(VIEW.height - GUTTER);
  });

  it('floors the LEFT/TOP at the gutter and the AppBar inset (F7-3)', () => {
    // A near-top-left cursor: x floors at the 8px gutter; y floors at BAR_H+8 = 44
    // (NOT 8) so the panel clears the AppBar overlay and never opens under it.
    const a = clampMenuAnchor({ x: 0, y: 0 }, VIEW, MENU, opts);
    expect(a.x).toBe(GUTTER); // 8
    expect(a.y).toBe(BAR_H + GUTTER); // 44
  });

  it('a near-top double-click yields y ≥ BAR_H + gutter (clears the bar — F7-3)', () => {
    const a = clampMenuAnchor({ x: 600, y: 10 }, VIEW, MENU, opts);
    expect(a.y).toBeGreaterThanOrEqual(BAR_H + GUTTER); // never under the bar
    expect(a.y).toBe(BAR_H + GUTTER);
  });

  it('degenerate viewport NARROWER than the menu pins x to the gutter, not negative (Math.max branch)', () => {
    // viewportW (180) − menuW (222) − gutter (8) = −50 → Math.max(gutter, −50)=8.
    const a = clampMenuAnchor({ x: 100, y: 400 }, { width: 180, height: 900 }, MENU, opts);
    expect(a.x).toBe(GUTTER); // pinned to the gutter, NOT −50
    expect(a.x).toBeGreaterThanOrEqual(0);
  });

  it('degenerate viewport SHORTER than the menu pins y to the top floor, not negative (Math.max branch)', () => {
    // viewportH (90) − menuH (96) − gutter (8) = −14 → Math.max(BAR_H+gutter, −14)=44.
    const a = clampMenuAnchor({ x: 600, y: 50 }, { width: 1600, height: 90 }, MENU, opts);
    expect(a.y).toBe(BAR_H + GUTTER); // pinned to the top floor (44), NOT −14
    expect(a.y).toBeGreaterThanOrEqual(0);
  });

  it.each([
    // cursor, viewport, expected — table over positions × viewport sizes (F7-3).
    { name: 'inside', cursor: { x: 300, y: 300 }, view: { width: 1280, height: 720 }, expected: { x: 300, y: 300 } },
    { name: 'right overflow', cursor: { x: 1270, y: 300 }, view: { width: 1280, height: 720 }, expected: { x: 1280 - 222 - 8, y: 300 } },
    { name: 'bottom overflow', cursor: { x: 300, y: 715 }, view: { width: 1280, height: 720 }, expected: { x: 300, y: 720 - 96 - 8 } },
    { name: 'top-left corner', cursor: { x: 2, y: 2 }, view: { width: 1280, height: 720 }, expected: { x: 8, y: 44 } },
    { name: 'bottom-right corner', cursor: { x: 1279, y: 719 }, view: { width: 1280, height: 720 }, expected: { x: 1280 - 222 - 8, y: 720 - 96 - 8 } },
  ])('table: $name', ({ cursor, view, expected }) => {
    expect(clampMenuAnchor(cursor, view, MENU, opts)).toEqual(expected);
  });

  it('the clamped panel box is FULLY inside the viewport for any cursor (sweep)', () => {
    const view = { width: 1000, height: 700 };
    for (let cx = -50; cx <= 1050; cx += 137) {
      for (let cy = -50; cy <= 750; cy += 113) {
        const a = clampMenuAnchor({ x: cx, y: cy }, view, MENU, opts);
        expect(a.x).toBeGreaterThanOrEqual(GUTTER);
        expect(a.y).toBeGreaterThanOrEqual(BAR_H + GUTTER);
        expect(a.x + MENU.width).toBeLessThanOrEqual(view.width - GUTTER + 1e-9);
        expect(a.y + MENU.height).toBeLessThanOrEqual(view.height - GUTTER + 1e-9);
      }
    }
  });
});

// ── F7 spawn point: frozen DPI-aware world point + title-bar-under-cursor offset ─

describe('F7 spawn point: screenToWorldPoint + F7-D4 header offset (F7-4 / F7-6)', () => {
  // Mosaic's real node header height (CanvasView HEADER_H). The spawned node is
  // placed so its draggable header lands UNDER the cursor: x left by HEADER_H, y up
  // by HEADER_H/2 — both in WORLD px, so the offset is identical at every zoom.
  const HEADER_H = 26;

  /**
   * The full F7 spawn pipeline, exactly as CanvasView assembles it: the DPI-aware
   * REAL world point from screenToWorldPoint (NOT the mockup's naive
   * screen÷zoom), then the F7-D4 header offset. Asserting this end-to-end with
   * ABSOLUTES is the load-bearing X-4 guard (lessons #1) — a round-trip alone, or
   * the naive transform, would silently pass at sf=1/offset=0/zoom=1.
   */
  const spawnXY = (screen: { x: number; y: number }, camera: { panX: number; panY: number; zoom: number }, offset: { x: number; y: number }, sf: number) => {
    const world = screenToWorldPoint(screen, camera, offset, sf);
    return { x: world.x - HEADER_H, y: world.y - HEADER_H / 2 };
  };

  it.each([
    { sf: 1, off: { x: 0, y: 0 } },
    { sf: 1, off: { x: 1920, y: 120 } },
    { sf: 1.25, off: { x: 0, y: 0 } },
    { sf: 1.25, off: { x: 1920, y: 120 } },
  ])('spawns at world(screen) − header offset, ABSOLUTE (sf=$sf) — F7-4/F7-6', ({ sf, off }) => {
    const camera = { panX: 40, panY: 20, zoom: 2 }; // zoom ≠ 1
    const screen = { x: 800, y: 450 };
    // Hand-computed world: x = (800·sf + off.x)/2 + 40 ; y = (450·sf + off.y)/2 + 20.
    const expectedWorldX = (screen.x * sf + off.x) / camera.zoom + camera.panX;
    const expectedWorldY = (screen.y * sf + off.y) / camera.zoom + camera.panY;
    const got = spawnXY(screen, camera, off, sf);
    expect(got.x).toBeCloseTo(expectedWorldX - HEADER_H, 6);
    expect(got.y).toBeCloseTo(expectedWorldY - HEADER_H / 2, 6);
    // And it must NOT equal the mockup's naive (no sf, no offset) transform whenever
    // sf≠1 or offset≠0 — proving the DPI-aware path is used (Cross-Cutting §4).
    if (sf !== 1 || off.x !== 0 || off.y !== 0) {
      const naiveWorldX = screen.x / camera.zoom + camera.panX;
      expect(got.x).not.toBeCloseTo(naiveWorldX - HEADER_H, 3);
    }
  });

  it('absolute spawn with zoom≠1 AND sf≠1 AND offset≠0 (hand-computed, the X-4 guard)', () => {
    // sf 1.25, offset {1920, 240}, zoom 2, pan {40,20}, screen (800, 450).
    // world.x = (800·1.25 + 1920)/2 + 40 = (1000 + 1920)/2 + 40 = 1460 + 40 = 1500.
    // world.y = (450·1.25 + 240)/2 + 20 = (562.5 + 240)/2 + 20 = 401.25 + 20 = 421.25.
    const got = spawnXY({ x: 800, y: 450 }, { panX: 40, panY: 20, zoom: 2 }, { x: 1920, y: 240 }, 1.25);
    expect(got.x).toBeCloseTo(1500 - HEADER_H, 6); // 1474
    expect(got.y).toBeCloseTo(421.25 - HEADER_H / 2, 6); // 408.25
  });

  it('the header offset is identical at zoom ∈ {0.5, 1, 2} (world-space offset — F7-6)', () => {
    // Freeze the WORLD point; the offset is a fixed world-px delta from it, so the
    // spawned x/y are the same regardless of the camera zoom at pick time.
    const world = { x: 1000, y: 600 };
    const offsetX = world.x - HEADER_H;
    const offsetY = world.y - HEADER_H / 2;
    expect(offsetX).toBe(974);
    expect(offsetY).toBe(587);
    // Re-derive via the pipeline at three zooms but the SAME frozen world point.
    for (const zoom of [0.5, 1, 2]) {
      // Choose a screen point that maps to `world` at this zoom (sf 1, offset 0).
      const screen = { x: (world.x - 0) * zoom, y: (world.y - 0) * zoom };
      const got = spawnXY(screen, { panX: 0, panY: 0, zoom }, { x: 0, y: 0 }, 1);
      expect(got.x).toBeCloseTo(offsetX, 6);
      expect(got.y).toBeCloseTo(offsetY, 6);
    }
  });
});
