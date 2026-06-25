import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import type { CanvasNode, CanvasState } from '../../src/shared/canvas';
import type { MosaicApi } from '../../src/shared/types';

/**
 * Feature 4 — clicking an overlapping terminal raises it to the front (the top of
 * the node stacking order within the world container). Raise == reinsert the
 * node's key last in `nodes` (paint order is insertion order), shared across
 * windows, session-only. These assert the end-to-end behavior through the
 * mirrored `__canvasState`: a plain left press raises (body and via startDrag), a
 * Shift/Ctrl-held press does NOT, the raise is cross-window, and xterm survives
 * the DOM reorder (scrollback intact — criterion 9, the stable-key safeguard).
 */

type RaiseWindow = Window & {
  mosaic: MosaicApi;
  __canvasState?: () => CanvasState;
  __terminals?: Record<string, () => string>;
};

const readCanvas = (page: Page): Promise<CanvasState> =>
  page.evaluate(() => (window as unknown as RaiseWindow).__canvasState!());

const nodeKeys = (page: Page): Promise<string[]> =>
  page.evaluate(() => Object.keys((window as unknown as RaiseWindow).__canvasState!().nodes));

const canvasIdOf = async (page: Page): Promise<string> => {
  const id = Object.values((await readCanvas(page)).assignments)[0];
  if (!id) throw new Error('no canvas assigned to this window');
  return id;
};

const ownNodeId = async (page: Page): Promise<string> => {
  const displayId = await page.evaluate(() => new URLSearchParams(location.search).get('displayId'));
  return `term-${displayId}`;
};

const resetCameraToOrigin = async (page: Page, canvasId: string): Promise<void> => {
  await page.evaluate(
    (id) =>
      (window as unknown as RaiseWindow).mosaic.canvas.dispatch({
        type: 'setCamera',
        canvasId: id,
        camera: { panX: 0, panY: 0, zoom: 1 },
      }),
    canvasId,
  );
  await expect.poll(async () => (await readCanvas(page)).cameras[canvasId]?.panX).toBe(0);
};

const addNode = async (page: Page, node: CanvasNode): Promise<void> => {
  await page.evaluate((n) => (window as unknown as RaiseWindow).mosaic.canvas.dispatch({ type: 'addNode', node: n }), node);
  await expect.poll(async () => Boolean((await readCanvas(page)).nodes[node.id])).toBe(true);
};

const waitForTerminal = (page: Page, nodeId: string): Promise<unknown> =>
  page.waitForFunction((id) => typeof (window as unknown as RaiseWindow).__terminals?.[id] === 'function', nodeId);

const HEADER_H = 26; // CanvasView node header height

/**
 * Press the exposed HEADER strip of `nodeId` at the given button/modifier. The
 * two nodes overlap horizontally — the rear is offset to the left, the front to
 * the right — so each leaves one vertical strip uncovered regardless of which is
 * on top: the rear's LEFT edge, the front's RIGHT edge. We hit the HEADER (top
 * 26px) rather than the terminal body so the press lands on a plain div with the
 * `startDrag` handler — never on the xterm WebGL canvas, which keeps the gesture
 * deterministic across repeated interactions. A pure down+up (no move) raises
 * without dragging.
 *
 * Uses a LOCATOR click with a strip-relative `position`, so Playwright auto-waits
 * for the element to be stable (not mid-animation) and re-resolves its on-screen
 * position at click time — robust to a residual focal-zoom tween still settling
 * the world transform from an earlier test.
 */
const clickNodeStrip = async (
  page: Page,
  nodeId: string,
  side: 'left' | 'right',
  opts: { button?: 'left' | 'middle' | 'right'; modifier?: 'Shift' | 'Control' } = {},
): Promise<void> => {
  const node = page.locator(`[data-node-id="${nodeId}"]`);
  const box = await node.boundingBox();
  if (!box) throw new Error(`${nodeId} has no bounding box`);
  // Strip-relative position (within the node's own rendered box). The right strip
  // stops short of the far-right ✕ close button (which carves out the header corner).
  const x = side === 'left' ? 12 : box.width - 40;
  await node.click({
    position: { x, y: HEADER_H / 2 },
    button: opts.button ?? 'left',
    modifiers: opts.modifier ? [opts.modifier] : [],
  });
};

/** Raise the rear node by pressing its exposed LEFT header strip. */
const raiseRear = (page: Page, rear: string, opts?: Parameters<typeof clickNodeStrip>[3]): Promise<void> =>
  clickNodeStrip(page, rear, 'left', opts);

/** Raise the front node by pressing its exposed RIGHT header strip. */
const raiseFront = (page: Page, front: string, opts?: Parameters<typeof clickNodeStrip>[3]): Promise<void> =>
  clickNodeStrip(page, front, 'right', opts);

/**
 * Plain left press on the exposed LEFT strip of `nodeId`'s terminal BODY (below
 * the header) — covers the node-wrapper `onPointerDown` raise path specifically
 * (distinct from the header's `startDrag`). Criterion 5 is "a press on the node
 * body raises it". A strip-relative locator click auto-waits for stability.
 */
const pressNodeBodyLeft = async (page: Page, nodeId: string): Promise<void> => {
  await page.locator(`[data-node-id="${nodeId}"]`).click({ position: { x: 12, y: HEADER_H + 40 } });
};

test.describe('click-to-raise (single window)', () => {
  let app: ElectronApplication;
  let page: Page;
  let rear: string; // the seeded own node (added first)
  const front = 'raise-front'; // spawned second, overlaps rear to the right
  let canvasId: string;

  test.beforeAll(async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-raise-'));
    app = await _electron.launch({
      args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
    });
    page = await app.firstWindow();
    await page.getByRole('button', { name: /Enter the workspace/ }).click();
    await page.waitForFunction(() => typeof (window as unknown as RaiseWindow).__canvasState === 'function');
    canvasId = await canvasIdOf(page);
    rear = await ownNodeId(page);
    await waitForTerminal(page, rear);
    await resetCameraToOrigin(page, canvasId);
    // The seeded node sits near world (40,40). Add an overlapping node offset to
    // the right so the rear node's LEFT strip stays exposed and hittable.
    const r = (await readCanvas(page)).nodes[rear]!;
    await addNode(page, {
      kind: 'terminal',
      id: front,
      canvasId,
      x: r.x + 360,
      y: r.y,
      width: 800,
      height: 480,
      ptyId: front,
    });
    // The just-added node is last in insertion order ⇒ paints on top.
    await expect.poll(() => nodeKeys(page)).toContain(front);
  });

  test.afterAll(async () => {
    await app?.close();
  });

  test.beforeEach(async () => {
    await resetCameraToOrigin(page, canvasId);
  });

  test('a left press on the rear node BODY raises it to the front (criterion 5)', async () => {
    // Front node is currently last (top). Press the rear's exposed body left strip
    // — the wrapper onPointerDown path (a body click, not the header drag).
    const keysBefore = await nodeKeys(page);
    expect(keysBefore[keysBefore.length - 1]).toBe(front); // front is on top to start
    await pressNodeBodyLeft(page, rear);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(rear);
  });

  test('then a left press on the other node raises it back above (criterion 5)', async () => {
    // After the previous test, rear is on top. Click the front node's header (its
    // exposed RIGHT portion) to raise it again — exercising the startDrag raise
    // path with a pure click (no move), so the node does NOT move (criterion 7).
    const box = await page.locator(`[data-node-id="${front}"]`).boundingBox();
    if (!box) throw new Error('front node has no bounding box');
    const xBefore = (await readCanvas(page)).nodes[front]!.x;
    await page.mouse.move(box.x + box.width - 40, box.y + 13); // header right strip, LEFT of the ✕ close button
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(front);
    expect((await readCanvas(page)).nodes[front]!.x).toBe(xBefore); // click-only: no drag move
  });

  test('dragging the rear node header raises AND moves it (criterion 7)', async () => {
    // Put front on top first so the rear is genuinely behind.
    await raiseFront(page, front);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(front);

    const header = page.locator(`[data-node-id="${rear}"] > div`).first();
    const box = await header.boundingBox();
    if (!box) throw new Error('rear header has no bounding box');
    const xBefore = (await readCanvas(page)).nodes[rear]!.x;
    await page.mouse.move(box.x + 12, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 12 + 120, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();

    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(rear); // raised
    await expect.poll(async () => (await readCanvas(page)).nodes[rear]!.x).toBeGreaterThan(xBefore); // moved
  });

  test('a Shift-held press does NOT raise (shift-pan wins, criterion 6)', async () => {
    // Front on top first.
    await raiseFront(page, front);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(front);
    const keysBefore = await nodeKeys(page);

    await raiseRear(page, rear, { modifier: 'Shift' });
    await page.waitForTimeout(120);
    expect(await nodeKeys(page)).toEqual(keysBefore); // order unchanged — Shift never raised
  });

  test('a Ctrl-held press does NOT raise (ctrl-zoom wins, criterion 6)', async () => {
    await raiseFront(page, front);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(front);
    const keysBefore = await nodeKeys(page);

    await raiseRear(page, rear, { modifier: 'Control' });
    await page.waitForTimeout(120);
    expect(await nodeKeys(page)).toEqual(keysBefore); // order unchanged — Ctrl never raised
  });

  test('a middle- or right-button press does NOT raise (criterion 6, D-Q4)', async () => {
    await raiseFront(page, front);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(front);
    const keysBefore = await nodeKeys(page);

    await raiseRear(page, rear, { button: 'middle' });
    await page.waitForTimeout(80);
    expect(await nodeKeys(page)).toEqual(keysBefore);

    await raiseRear(page, rear, { button: 'right' });
    await page.waitForTimeout(80);
    expect(await nodeKeys(page)).toEqual(keysBefore);
  });

  test('the raised node is the LAST node child of the world container in the DOM', async () => {
    await raiseRear(page, rear);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(rear);
    const lastDomNodeId = await page.evaluate(() => {
      const ids = [...document.querySelectorAll('[data-node-id]')].map((el) => el.getAttribute('data-node-id'));
      return ids[ids.length - 1];
    });
    expect(lastDomNodeId).toBe(rear); // DOM order tracks insertion order ⇒ raised paints on top
  });

  test('xterm survives the reorder: scrollback intact across repeated raises (criterion 9)', async () => {
    const readRear = (): Promise<string> =>
      page.evaluate((id) => (window as unknown as RaiseWindow).__terminals?.[id]?.() ?? '', rear);

    // Type a unique marker into the rear terminal.
    await raiseRear(page, rear); // raise the rear node to the top so its body is hittable
    await page.locator(`[data-node-id="${rear}"] .xterm`).click(); // focus xterm
    await page.keyboard.type('echo MOSAIC_F4""_KEEP');
    await page.keyboard.press('Enter');
    await expect.poll(readRear, { timeout: 25_000 }).toContain('MOSAIC_F4_KEEP');

    // Raise the other node, then raise the rear back — repeatedly reordering the DOM.
    await raiseFront(page, front);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(front);
    await raiseRear(page, rear);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(rear);
    await raiseFront(page, front);
    await raiseRear(page, rear);

    // The terminal was MOVED, not remounted: its scrollback (the typed marker) is
    // still present and its reader is the same registered function (no remount/respawn).
    expect(await readRear()).toContain('MOSAIC_F4_KEEP');
  });

  test('a locked workspace suppresses raise (lock > raise precedence, criterion 10)', async () => {
    const lockButton = page.getByRole('button', { name: /Lock the view|Unlock/ });
    // Front on top first, then lock.
    await raiseFront(page, front);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(front);
    await lockButton.click();
    await expect.poll(() => lockButton.getAttribute('aria-pressed')).toBe('true'); // lock engaged
    const keysLocked = await nodeKeys(page);

    // A plain left press on the rear node must NOT raise while locked.
    await pressNodeBodyLeft(page, rear);
    await page.waitForTimeout(120);
    expect(await nodeKeys(page)).toEqual(keysLocked); // order unchanged — lock suppressed raise

    // Unlock and confirm raise works again (leaves the suite unlocked).
    await lockButton.click();
    await pressNodeBodyLeft(page, rear);
    await expect.poll(() => nodeKeys(page).then((k) => k[k.length - 1])).toBe(rear);
  });
});

// ── cross-window: a raise in window 1 reorders the mirror in window 2 (criterion 8) ──

const DISPLAYS = [
  { id: 'L', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
  { id: 'R', bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
];

test.describe('click-to-raise (cross-window)', () => {
  let app: ElectronApplication;
  const pages = new Map<string, Page>();

  test.beforeAll(async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'mosaic-raise-multi-'));
    app = await _electron.launch({
      args: [resolve(__dirname, '../../out/main/index.js'), `--user-data-dir=${userDataDir}`],
      env: { ...process.env, MOSAIC_FAKE_DISPLAYS: JSON.stringify(DISPLAYS) },
    });
    await expect.poll(() => app.windows().length).toBe(2);
    for (const p of app.windows()) {
      const id = await p.evaluate(() => new URLSearchParams(location.search).get('displayId'));
      if (id) pages.set(id, p);
    }
    expect([...pages.keys()].sort()).toEqual(['L', 'R']);
    await pages.get('L')!.getByRole('button', { name: /Enter the workspace/ }).click();
    for (const p of pages.values()) {
      await p.waitForFunction(() => typeof (window as unknown as RaiseWindow).__canvasState === 'function');
    }
  });

  test.afterAll(async () => {
    await app?.close();
  });

  test('a raise dispatched in window L reorders the mirrored nodes in window R (criterion 8)', async () => {
    const initiator = pages.get('L')!;
    const other = pages.get('R')!;
    const canvasId = (await readCanvas(initiator)).assignments.L;
    expect(canvasId).toBeTruthy();
    expect((await readCanvas(initiator)).assignments.R).toBe(canvasId); // L and R share one canvas

    // term-L is added before term-R, so term-L is currently NOT last. Raise term-L
    // from window L; window R's mirror must reorder the same way (term-L now last).
    const keysL = await nodeKeys(initiator);
    expect(keysL).toContain('term-L');
    expect(keysL[keysL.length - 1]).not.toBe('term-L');

    await initiator.evaluate(() =>
      (window as unknown as RaiseWindow).mosaic.canvas.dispatch({ type: 'raiseNode', id: 'term-L' }),
    );

    await expect.poll(() => nodeKeys(initiator).then((k) => k[k.length - 1])).toBe('term-L');
    await expect.poll(() => nodeKeys(other).then((k) => k[k.length - 1])).toBe('term-L'); // mirror reordered
  });
});
