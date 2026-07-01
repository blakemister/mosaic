---
type: reference
title: Mosaic v-next — Architecture Decision
description: The v-next owned-node render-fork architecture decision (design panel + spike) — HYBRID chosen.
visibility: private
up: /tasks/_index.md
created: 2026-06-24
updated: 2026-07-01
---
# Mosaic v-next — Phase 1 Architecture Decision (design panel + spike)

> Binding decision for the owned-node render fork. Spike empirically validated option (a) setBounds math on Electron 42.4.1/Win11 (bounds landed exactly at the hand-computed prediction incl. negative-x seam clip; view interactive; security guards install). HYBRID chosen.
>
> **As-built note (added during doc reconciliation):** the HYBRID fork shipped as decided; a few sub-decisions below were REFINED during the build (this record is preserved as the pre-implementation snapshot). The editor has no `EditorChannel`/`EditorManager` — it reads AND saves through `FilesChannel` (`files:read-file` / `files:write`), with the `ITextModel` kept renderer-side (no main-held blob). The files node shipped **stateless** (no `FSWatcher`). FS confinement uses `fs.realpathSync` real-path canonicalisation, not lexical `path.resolve` (a junction-escape fix — `tasks/lessons.md` #17). See `SPEC.md` § v-next for the as-built design.

## DECISION (the fork, resolved)

**Chosen: HYBRID — DOM-rendered nodes ride the existing canonical CSS world-container transform; ONLY the browser node uses a native `WebContentsView` overlay positioned by main via `setBounds` derived from that same `worldContainerTransform`, both behind one abstract node-render interface that keeps the browser kind movable to a shared-texture compositor (b) later without touching the canvas.**

- **DOM kinds (ride the CSS transform): `terminal`, `files`, `editor`.** They are trusted, owned, renderer-DOM content — React children of the world container `<div>` whose single `transform: translate(tx,ty) scale(s)` is applied **once** (`CanvasView.tsx:390`), never per node. They inherit pan/zoom, cross-window drag, focal-zoom tween, and the DPI-correct landing **for free, with zero new transform code and zero new off-identity surface**. This is unanimous across all three designs and affirmed by all three judges.
- **Native-overlay kind (one only): `browser`.** You cannot `loadURL` an arbitrary cross-origin site into the trusted sandboxed Mosaic renderer without destroying `contextIsolation`/`sandbox`/`nodeIntegration` — the #1 NEVER guardrail. It **must** be an out-of-process `WebContentsView`. Pay the native-overlay doctrine tax (#1/#2 `setBounds`, #6, #13) exactly once, on the one kind with no alternative.
- **Pure-(a) (overlay-all) is rejected:** it demotes three working DOM kinds (terminal especially) to opaque, pointer-opaque, z-above, axis-aligned-only overlays — manufacturing the exact two-process drift hazard (#1) and gesture-swallowing (#6) the doctrine exists to kill, ×4, for **zero** interactivity gain. Strictly more risk, more end-paths.
- **Pure-(b) (OSR compositor) is rejected for v1:** "much more work" (per-monitor WebGL/WebGPU context, texture lifecycle, input/IME **re-synthesis**) and its fatal flaw — **OSR does not compose popups** — directly fails DoD #2 "interactively usable" for the one kind (browser) that must show dropdowns/autocomplete/IME. (b) remains the deferred future for true compositing/rotation and to dissolve the ~16-context cap.
- **Reversibility is structural:** the browser kind's renderer presence (`OverlayHost` push + DOM placeholder) and main-side `WebContentsViewManager` are the *only* things the (a)→(b) move swaps (push `setBounds` → push a texture-quad transform; `WebContentsViewManager` → `OsrTextureManager`). `CanvasView`, the `NODE_BODIES` registry, the three DOM kinds, and the pure `overlayBounds` math are **untouched** — the DIP-rect math even stays valid; only the consumer changes.

**Weighted verdict:** `ship-interactive-first` (Judge 8.4) is the lead synthesis substrate for its honest framing and reversible interface; `doctrine-correctness-first` (8.1) contributes the **renderer-sole-evaluator / dumb-main-applier** rule (the strongest single move — it collapses two-process drift to one evaluation site); `future-proof-reuse-first` (7.5) contributes the clean `OverlayHost`/`NodePlacement` split **but its `overlayBounds` ships a real off-identity bug** (Judge 3) that this decision corrects below.

## NODE-RENDER INTERFACE (the reversible seam)

### shared/pure (`src/shared/`) — no Electron, no React

```ts
// src/shared/canvas.ts — replaces the flat terminal-only type at canvas.ts:13-25
export type NodeKind = 'terminal' | 'browser' | 'files' | 'editor';
export type BaseNode = {
  id: NodeId; canvasId: CanvasId;
  x: number; y: number; width: number; height: number; // world-space top-left + size, PHYSICAL px
};
export type TerminalNode = BaseNode & { kind: 'terminal'; ptyId: string };   // ptyId MOVES into the variant
export type BrowserNode  = BaseNode & { kind: 'browser';  url: string };
export type FilesNode    = BaseNode & { kind: 'files';    cwd: string };
export type EditorNode   = BaseNode & { kind: 'editor';   path?: string };   // path optional: unsaved scratch buffer
export type CanvasNode   = TerminalNode | BrowserNode | FilesNode | EditorNode;
// Reducer (canvas.ts:116-156), canvas-store.ts, viewForDisplay/minimapRects: NO change — base-field-only.
```

```ts
// src/shared/node-overlay.ts — PURE. The ONE place an overlay rect is computed.
// It APPLIES the canonical worldContainerTransform to a node's world rect; it never re-derives
// screen coords. Table-tested off-identity (zoom≠1 AND scaleFactor≠1 AND offset≠0), absolute output.
import { Camera, Point, worldContainerTransform } from './geometry';

export type DipRect = { x: number; y: number; width: number; height: number };

/**
 * A browser node's BODY rect (below the 26px header) in this window's CSS/DIP px — exactly what
 * WebContentsView.setBounds consumes (DIP == this window's CSS px == window.setBounds space).
 *
 * CRITICAL (Judge-3 finding): the header lives INSIDE the world container's scale() and carries NO
 * counter-scale (CanvasView.tsx:447, HEADER_H=26), so on screen it occupies headerPx * t.scale DIP,
 * NOT a fixed headerPx. The header offset and the height inset MUST scale by t.scale. A fixed-DIP
 * header is the classic off-identity bug: correct at zoom===1, drifts by headerPx*(1-scale) otherwise.
 */
export const overlayBounds = (
  node: { x: number; y: number; width: number; height: number },
  camera: Camera,
  physicalOffset: Point,
  scaleFactor: number,
  headerPx: number,                                  // HEADER_H (26)
): DipRect => {
  const t = worldContainerTransform(camera, physicalOffset, scaleFactor);   // SAME pure fn — geometry.ts:177
  const headerDip = headerPx * t.scale;              // scales with the container — NOT fixed DIP
  // Round EDGES, derive size from rounded edges, so seam-adjacent overlays stay edge-contiguous
  // (round(x)+round(w) != round(x+w) opens a 1px seam gap — Judge-1 finding).
  const left  = Math.round(node.x * t.scale + t.translateX);
  const right = Math.round((node.x + node.width)  * t.scale + t.translateX);
  const top   = Math.round(node.y * t.scale + t.translateY + headerDip);
  const bot   = Math.round((node.y + node.height) * t.scale + t.translateY);
  return { x: left, y: top, width: right - left, height: Math.max(0, bot - top) };
};

/** The view's own content-zoom factor (webContents.setZoomFactor). ASSERTED, NOT DERIVED — the
 *  spike MUST decide between camera.zoom and camera.zoom/scaleFactor on a real 125% monitor
 *  (see SPIKE SCOPE step 5). Until the spike proves it, this is the single unverified transform claim. */
export const overlayContentZoom = (camera: Camera, scaleFactor: number): number =>
  camera.zoom; // PROVISIONAL — spike confirms zoom vs zoom/scaleFactor
```

### renderer (`src/renderer/`) — the registry replacing `CanvasView.tsx:409`

```ts
// src/renderer/canvas/node-registry.tsx — every body fills 100%×100%, reads ONLY id, is memo'd.
import { memo, type ComponentType } from 'react';
import type { NodeKind } from '../../shared/canvas';
export type NodeBody = ComponentType<{ id: NodeId }>;

export const NODE_BODIES: Record<NodeKind, NodeBody> = {
  terminal: TerminalPane,               // already memo'd on id (TerminalPane.tsx:115)
  files:    memo(FilesPane),            // pure DOM, rides CSS transform
  editor:   memo(EditorPane),           // Monaco DOM, rides CSS transform (+ internal layout() reconcile)
  browser:  memo(BrowserPlaceholder),  // transparent div[data-node-id] ONLY; real pixels = main's overlay
};
```

```tsx
// CanvasView.tsx — REPLACES the literal at line 409. Wrapper(403)/header(405)/body-box(408) UNCHANGED.
const Body = NODE_BODIES[n.kind];     // exhaustive over NodeKind; TS errors if a kind is unhandled
<div style={{ position: 'absolute', top: HEADER_H, left: 0, right: 0, bottom: 0 }}>
  <Body id={n.id} />
</div>
```

**The browser overlay push — renderer is the SOLE evaluator, main is a dumb applier** (the decisive move from `doctrine-correctness-first`, Judge-2-affirmed: it collapses the two-process drift hazard to **one evaluation site**; main owns no transform math so it cannot drift). The bounds are owned by the **canvas, keyed to node id** — NOT by the placeholder body (an unmounting placeholder must not stop bounds updates). To structurally guard the two-push-site rule, both writers funnel through **one** helper:

```ts
// CanvasView.tsx — ONE pushOverlayBounds(camera) called from BOTH camera-write paths.
const pushOverlayBounds = (camera: Camera) => {
  for (const n of browserNodes) {
    const rect = overlayBounds(n, camera, physicalOffset, scaleFactor, HEADER_H);
    window.mosaic.browser.setBounds({ id: n.id, displayId, rect }); // displayId routes to this window's view
  }
};
// SITE 1 — React render path (CanvasView.tsx:345, where t = worldContainerTransform is computed): steady-state pan/zoom/reassign.
// SITE 2 — applyFrame rAF (CanvasView.tsx:140-153): the focal-zoom tween writes world.style.transform with NO React render.
//          pushOverlayBounds(inFlightCamera) right after, using the SAME camera — or the overlay lags the DOM the whole tween.
```

### main (`src/main/`) — one manager per owned-resource kind, all the PtyManager skeleton

```ts
// The three-method contract every owned-resource manager satisfies (copy src/main/pty-manager.ts).
export type OwnedNodeManager = { destroy(id: NodeId): void; destroyAll(): void };
// destroyAll() of EACH manager wired ONCE next to ptyManager.killAll() at index.ts:188 (before-quit).
```

| Kind | Renderer body | Main manager | Holds OS handle? | Pushes `setBounds`? |
|---|---|---|---|---|
| terminal | xterm (DOM) | `PtyManager` (exists; rename `kill`→`destroy`/`killAll`→`destroyAll` or adapt) | PTY | no |
| files | tree/list (DOM) | `FilesManager` | `FSWatcher` (or stateless — see Flagged) | no |
| editor | Monaco (DOM) | `EditorManager` | `ITextModel`/file handle | no |
| browser | placeholder + push | `WebContentsViewManager` | `WebContents` | **yes** |

```ts
// src/main/web-contents-view-manager.ts — PtyManager shape verbatim: idempotent create, benign-race
// mutate, destroy-only-on-removeNode, central destroyAll, NEVER killed on unmount.
class WebContentsViewManager {
  #views = new Map<NodeId, WebContentsView>();
  create(req: BrowserCreateRequest): void {
    if (this.#views.has(req.id)) return;                       // idempotent — survives remount (PtyManager:36)
    const url = assertHttpUrl(req.url);                         // validate BEFORE loadURL
    const view = new WebContentsView({ webPreferences: GUEST_WEB_PREFERENCES }); // NO mosaic preload
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.webContents.on('will-navigate', (e, to) => { if (!isHttpUrl(to)) e.preventDefault(); });
    view.webContents.on('did-navigate',  () => this.#broadcast(req.id, view));
    view.webContents.on('page-title-updated', () => this.#broadcast(req.id, view));
    this.#views.set(req.id, view);
    void view.webContents.loadURL(url);
  }
  setBounds(id: NodeId, displayId: string, rect: DipRect): void { // benign-race: warn on unknown id, never throw
    const v = this.#views.get(id); if (!v) return;               // attach to that window's contentView once; v.setBounds(rect)
  }
  navigate(id, url): void { /* assertHttpUrl + loadURL, warn on unknown id */ }
  destroy(id: NodeId): void { const v = this.#views.get(id); if (!v) return; this.#views.delete(id); detachFromAllWindows(v); v.webContents.close(); } // ONLY on removeNode
  destroyAll(): void { for (const v of this.#views.values()) v.webContents.close(); this.#views.clear(); }
}
```

**setBounds-from-worldContainerTransform formula (expanded, for the proof + the off-identity test):**
```
t = worldContainerTransform(camera, physicalOffset, scaleFactor)   // scale = zoom/scaleFactor
left = node.x · t.scale + t.translateX = ((node.x − panX)·zoom − physicalOffset.x) / scaleFactor   // the ONE canonical formula
width = node.width · t.scale
top  = node.y · t.scale + t.translateY + HEADER_H·t.scale          // header scales (Judge-3 fix)
```
`physicalOffset` is subtracted in physical space and divided by `scaleFactor` — **never multiplied by zoom** (the lessons-#1 zoom-bug); `/scaleFactor` is applied **once** (the lessons-#2 double-apply trap). Output is window-content DIP px, exactly what `setBounds` and `win.setBounds` (`window-manager.ts:128`) consume.

**Seam-straddling.** ONE `WebContents` keyed by node id, created once. A `WebContentsView` instance has a single parent `contentView`, so v1 ships **majority-window**: the view is `addChildView`'d to the window holding the rect's majority and that window pushes its `overlayBounds(node, offsetA, sfA)`; the other window shows the placeholder skeleton until the node fully crosses. Full dual-window live straddle (two views sharing a session, or re-parent-on-cross) is a **logged follow-up** — the spike confirms Electron's clip behavior either way (SPIKE step 6). The DOM **header** (the drag affordance) is a renderer child in both windows, so cross-window node-drag rides the existing world-space `scene.drag` broadcast unchanged.

## SPIKE SCOPE (what the throwaway spike must empirically prove)

Throwaway, before any browser-node production code. DOM kinds (terminal/files/editor) are already proven by the live terminal — **the spike validates the NATIVE OVERLAY only.** Rig: the real mixed-DPI `MOSAIC_FAKE_DISPLAYS` (L 1920@100% / **M 1536@125%=1920 physical, primary** / R 1920@100%). One browser node loading a real site with a `<select>` dropdown and a text input. Ordered checklist:

1. **Bounds land where the transform predicts (the headline assertion).** Add the `__diag().overlayBounds[nodeId]` diag seam (the **main-computed** `setBounds` rect, NOT the placeholder's `boundingBox()`). With `camera={panX:40, panY:20, zoom:1.5}`, `scaleFactor:1.25`, `physicalOffset:{x:1920,y:0}` (a browser node at world `{x:1000, y:0, width:800, height:600}`, `HEADER_H=26`):
   - `t.scale = 1.5/1.25 = 1.2`; `t.translateX = (−40·1.5 − 1920)/1.25 = −1584`; `t.translateY = (−20·1.5)/1.25 = −24`.
   - `left = round(1000·1.2 − 1584) = round(−384) = −384`; `width = round(1800·1.2 − 1584) − (−384) = round(576) + 384 = 960`.
   - `headerDip = 26·1.2 = 31.2`; `top = round(0·1.2 − 24 + 31.2) = round(7.2) = 7`; `height = round(600·1.2 − 24) − 7 = round(696) − 7 = 689`.
   - **Assert `overlayBounds[nodeId] === {x:-384, y:7, width:960, height:689}` within ≤1px.** A **fixed-DIP-header** variant gives `top = round(0·1.2 − 24 + 26) = 2` (off by 5px → grows with zoom) and a **dropped `/scaleFactor`** variant lands `>50px` off — both must provably FAIL.
2. **It is interactive.** A scripted click at a known page coordinate inside the view registers (a button press changes page state / fires a console log); the text input accepts typed characters; focus lands in the view.
3. **A native popup composes above the canvas.** Open the `<select>` dropdown — its option list paints above the canvas DOM and is clickable (the exact capability OSR-(b) structurally cannot deliver; the reason (b) is rejected for v1).
4. **It survives unmount/reattach.** Type into a form / log into a page, simulate monitor reassignment (placeholder unmount → remount in the other window), assert the `WebContents` is the **same instance** with page state intact, bounds re-attached to the new host, and `destroy` was **NOT** called on unmount.
5. **Content-zoom is correct on the 125% monitor (resolves the one asserted-not-derived claim).** Render the page at `zoom ∈ {0.5, 2}` on the primary (sf=1.25); measure whether page CSS-px content is the same *physical* size as the surrounding DOM nodes when `setZoomFactor(camera.zoom)` vs `setZoomFactor(camera.zoom/scaleFactor)`. **Pick the one that matches physical size; bake it into `overlayContentZoom`.**
6. **The two hardest unverified mechanics** (each a gate, not polish): **(a)** the focal-zoom **tween** — sample `overlayBounds[nodeId]` and the world `<div>` transform at mid-tween rAF, assert they match (proves SITE 2 pushes); a visible cross-process **lag** here is the recorded trigger to re-open (a)-vs-(b) **for the browser kind only**. **(b)** the **gesture-passthrough** decision — build minimally and pick on Blake's real rig: (i) detach/hide the view on gesture-start, re-show on settle (flickers, and has the chicken-and-egg hole that a `pointerdown` over the opaque view never reaches the renderer — so a thin always-on-top transparent capture layer may be **mandatory**, Judge-1/Judge-3 finding), vs (ii) the transparent renderer capture layer. If **neither** is acceptable, that is the empirical trigger to fast-track (b) for the browser kind — a one-component swap behind this interface.

## SUCCESS CRITERIA (SPEC numbered style, ready to paste)

7. **Typed node model + migration:** `node.kind ∈ {terminal, browser, files, editor}` as a discriminated union (`shared/canvas.ts`), threaded through `canvas-store.ts`, `persistence.ts`, and the `NODE_BODIES` renderer registry; `ptyId` lives only on the `terminal` variant. The **existing terminal e2e stays green unchanged.** `loadLayout` accepts a `VERSION 1` file (does not `return null`), coerces any node missing `kind` to `'terminal'` with its exact `ptyId`, and preserves assignments+cameras — proven by a unit test loading a **static v1 fixture string** and asserting a **hand-computed absolute** v2 object (not a save→load round-trip).
8. **Browser node (native overlay):** a `WebContentsView` keyed to node id loads a real site, is interactively usable (click/type/focus register), composes native popups (a `<select>` dropdown paints above the canvas), and is positioned by `setBounds` derived from `overlayBounds` (the same `worldContainerTransform`). It **pans/zooms with the canvas at scaleFactor=1.25**, tracks the focal-zoom tween without lag (pushed from both `CanvasView.tsx:345` and `applyFrame`), and **survives monitor reassignment with page state intact** (idempotent create, never killed on unmount, central `destroyAll` at quit).
9. **File-browser node:** a renderer-DOM tree navigates the real filesystem (every path payload `path.resolve`d + confined to an allowed root, `fs` errors propagated never swallowed) and **opens a file into an editor node**; it rides the canonical CSS transform like the terminal (no native bounds).
10. **Editor node (Monaco):** edits text and reflows on node resize (`editor.layout()`); the `ITextModel` (buffer + undo + dirty flag) is keyed to node id and **survives unmount** (dispose the editor view, keep the model) so monitor reassignment loses no unsaved edits; clicks land on the correct character at `zoom ∈ {0.5, 2}` (Monaco `layout()` reconciled with canonical zoom — an intra-node reconcile, not a second transform). Monaco bundled into the renderer (`devDependencies`), workers resolving under the packaged path.
11. **Mixed-DPI invariant for new kinds:** `tests/e2e/dpi-alignment.spec.ts` proves every world point of every node kind collapses onto one continuous, uniform-physical-size line across the 125% seam at `zoom ∈ {0.5,1,2}`, `offset ≠ 0`. For the browser node specifically the assertion reads the **main-computed `__diag().overlayBounds[nodeId]`**, not the placeholder `boundingBox()`, and a `scaleFactor`-dropped landing is `>4px` off so a regression cannot pass.

## NON-GOALS (refuted traps, written-in)

- **No `SetParent` reparenting of foreign apps as a foundation.** Win32 `SetParent` to host a foreign top-level HWND inside a Mosaic window is out of scope and known-broken on Windows — DPI/rescale, focus/activation, message-loop ownership, modal dialogs, and DWM composition all break or leak. It is not a foundation for any node kind.
- **No mirror-a-window + synthetic-input interactivity.** Screen-capturing a foreign window to a texture and driving it by injecting synthetic mouse/keyboard events is out of scope and permanently refuted — unreliable across DPI/focus/elevation, racy, and a security/UX hazard. (A future passive Tier-2 *mirror without synthetic input* via a native capture sidecar is a separate, deferred run, distinct from this refuted hack.)
- **No Rust, no native addons, no capture sidecar this run.** This is Tier-1 owned-nodes only: pure TypeScript / Electron. The browser node is a `WebContentsView` we own; the file-browser and editor render content we own. Nothing embeds, mirrors, or captures a foreign OS window.
- **No rotation / non-axis-aligned nodes this run.** Native-overlay (a) is axis-aligned only (pan + uniform zoom). Free transform/rotate is the deferred (b) compositor's job and is not a v1 capability for any kind.

## FLAGGED DECISIONS (Ask-first boundaries the run trips, decided with rationale)

Only the **deps** "Ask first" clause was relaxed by the master prompt (§1). The two below are NOT relaxed; per autonomous **decide-log-continue**, each is decided here with a one-line rationale consistent with the doctrine and recorded for the run log:

- **IPC contract shape (`SPEC.md:265`) — DECIDED: add `BrowserChannel`/`FilesChannel`/`EditorChannel`.** Rationale: new owned nodes cannot function without their IPC blocks; they mirror `PtyChannel` exactly (`domain:verb` `as const` + derived union + invoke/handle and send/on shapes) in the one contract `shared/types.ts`, so the change is purely additive and conventional — no existing channel changes shape.
- **Persisted-assignment format + `VERSION 1→2` (`SPEC.md:266`) — DECIDED: bump and migrate, never reject.** Rationale: browser `url` / files `cwd` / editor `path` carry expensive restorable state worth persisting; `PersistedLayout` gains `nodes`. **Migration plan:** replace reject-on-mismatch with a per-version ladder in `loadLayout` — `version === 1` is **ACCEPTED** (never `return null`, which would wipe every existing user's assignments+cameras), re-seed/default `nodes`, coerce any node missing `kind → 'terminal'` with its exact `ptyId`; `version === 2` reads the typed union, coerces unknown `kind → 'terminal'` (fail-soft, `console.warn`, never silent), strips `ptyId` from non-terminal variants. The existing `version:0→null` test is rewritten. Guarded by an **absolute-output migration test**: load a static v1 fixture string, assert the hand-computed v2 object (`.kind==='terminal'`, exact `.ptyId`, assignments/cameras intact).
- **Per-kind variant fields — FIXED:** `BrowserNode.url: string`, `FilesNode.cwd: string`, `EditorNode.path?: string` (optional → unsaved scratch buffer); `ptyId` moves out of `BaseNode` onto `TerminalNode` only.
- **Dependencies — DECIDED:** **Monaco is the one new dep** (`devDependencies`, bundled into the renderer per packaging lesson #15, workers resolving under the packaged path, re-run the packaged check). **IPC validation is zero-dep hand-written guards (NO zod).** Rationale: the payloads are tiny flat shapes (`{id,url}`, `{id,displayId,rect}`, `{id,path}`, `{id,path,content}`); a ~40-line `shared/ipc-guards.ts` (`isBrowserCreateRequest`, `isDipRect`, `assertHttpUrl`, `assertConfinedPath`) is itself pure-unit-testable, adds zero supply-chain surface, and a schema lib fails the §1 necessity check ("never add a dep a few lines of owned code would solve").

## RESIDUAL RISKS for the build phase

- **Browser gesture pass-through over the opaque native view (the #1 risk, unanimous across judges).** A `WebContentsView` is always opaque/pointer-opaque/z-above renderer DOM, so Shift-drag-pan and Ctrl-click focal-zoom started *over* the page are swallowed — and a `pointerdown` over the view never reaches the renderer to trigger a "detach-on-gesture," so a thin always-on-top **transparent capture layer** is likely mandatory. **Mitigation:** SPIKE step 6(b) builds both candidates and picks on Blake's rig; enumerate every gesture end-path idempotently (release, release-off-surface in the bezel gap, pointercancel, blur, unmount-mid-gesture, second-gesture-before-first-settles — doctrine #6). **Guard:** the cross-window drag-handoff e2e (`todo.md:247`) is the prerequisite; a browser overlay is its hardest stress. If neither candidate is acceptable → fast-track (b) for the browser kind only.
- **Native overlay drifts/lags the DOM during a focal-zoom tween (two-process, two push sites).** Correct only if `pushOverlayBounds` fires from BOTH `CanvasView.tsx:345` and `applyFrame:140-153` every frame. **Mitigation:** funnel both writers through one `pushOverlayBounds(camera)` helper (no second call site to forget); renderer is the sole evaluator so main cannot drift. **Guard:** SPIKE step 6(a) samples `overlayBounds` vs the world transform at mid-tween and asserts a match; the off-identity test (step 1) catches a dropped `/scaleFactor` (`>50px`) and a fixed-DIP header (grows with zoom).
- **Header-scaling off-identity bug (Judge-3 found it shipped in one design).** A fixed-DIP `headerPx` is correct at `zoom===1` and drifts by `headerPx·(1−scale)` otherwise. **Mitigation:** `overlayBounds` uses `headerPx · t.scale`. **Guard:** SPIKE step 1 asserts `top=7` (scaled) and proves the fixed-DIP variant (`top=2`) FAILS.
- **Monaco hit-testing under an ancestor CSS `scale()` (known-fragile, not a maybe).** Monaco measures the DOM; at `zoom≠1` clicks can land on the wrong character, and its autocomplete widget can be clipped by the node's `overflow:hidden`. **Mitigation:** reconcile Monaco's `layout()` with the canonical zoom (intra-node, not a second transform); confirm the autocomplete widget is not clipped. **Guard:** click-test asserts the correct character at `zoom ∈ {0.5, 2}` with `offset ≠ 0`.
- **Seam-straddling overlay clipping (asserted, unverified — Judge-2 finding).** Electron's auto-clip-to-window behavior for a child view whose bounds extend past the content rect is assumed, not proven. **Mitigation:** v1 ships majority-window (placeholder skeleton in the other window); full dual-window straddle is a logged follow-up. **Guard:** SPIKE step 6 confirms clip behavior on the real rig; the DPI-alignment assertion reads `__diag().overlayBounds[nodeId]` across the 125% seam.
- **Editor model placement / unsaved-edit loss (Judge-2 flag on one design).** Putting authoritative text in main with debounced pushes opens a debounce-window data-loss gap on unmount-mid-typing. **Mitigation (doctrine-aligned):** keep the authoritative `ITextModel` renderer-side per context-pack §A.4; on unmount, **synchronously** serialize text+dirty+undo into a main-held opaque blob keyed to node id (no debounce), re-hydrate on remount; dispose only the view. `EditorManager` discards the blob only on explicit `removeNode` (optional confirm-on-dirty). **Guard:** type, reassign monitor mid-edit, assert no characters lost and dirty state intact.
- **Path traversal via files/editor IPC.** Every FS listing/read crosses IPC from the sandboxed renderer to main. **Mitigation:** `path.resolve` + confine to an allowed root, reject `..` escapes; propagate `fs` errors via the `invoke`/`handle` reject path, never swallow. **Guard:** a unit test asserts a traversal payload (`../../etc`) is rejected before any `fs` call.