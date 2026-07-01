---
type: reference
title: Mosaic v-next — Context Pack
description: The v-next Phase-0 GROUND context pack — the ground-truth inputs for the autonomous owned-nodes run.
visibility: private
up: /tasks/_index.md
created: 2026-07-01
updated: 2026-07-01
---
# Mosaic v-next — Context Pack (Phase 0 GROUND output)

## A. The current model & exactly what must generalize

### A.1 The canonical transform (verbatim) and the node render seam

**The ONE formula** (documented `src/shared/geometry.ts:162-164`): a child at world point `W` lands at this window's CSS px at `((W − pan)·zoom − physicalOffset) / scaleFactor`. World = PHYSICAL px (1 unit = 1 px on a 100% monitor). `physicalOffset` is subtracted **in physical space, NOT scaled by zoom** (`geometry.ts:166-169`); `÷ scaleFactor` converts physical px → that monitor's CSS px/DIP (`geometry.ts:170-175`).

`worldContainerTransform` (`src/shared/geometry.ts:177-185`), verbatim:
```ts
export const worldContainerTransform = (
  camera: Camera,
  physicalOffset: Point = { x: 0, y: 0 },
  scaleFactor = 1,
): ContainerTransform => ({
  scale: camera.zoom / scaleFactor,
  translateX: (-camera.panX * camera.zoom - physicalOffset.x) / scaleFactor,
  translateY: (-camera.panY * camera.zoom - physicalOffset.y) / scaleFactor,
});
```
Inverse `screenToWorldPoint` (`geometry.ts:188-196`):
```ts
x: (screen.x * scaleFactor + physicalOffset.x) / camera.zoom + camera.panX,
y: (screen.y * scaleFactor + physicalOffset.y) / camera.zoom + camera.panY,
```
`ContainerTransform = { translateX: number; translateY: number; scale: number }` (`geometry.ts:158`).

**Render seam.** Pan/zoom is applied **ONCE on the world container `<div>`**, never per node. `t = worldContainerTransform(camera, physicalOffset, scaleFactor)` (`CanvasView.tsx:345`) → CSS `transform: translate(tx,ty) scale(s)` with `transform-origin: 0 0` (`CanvasView.tsx:388-391`). Each node is a plain world-px wrapper `style={{ left:n.x, top:n.y, width:n.width, height:n.height }}` (`CanvasView.tsx:393-412`, line 403). **The new-kind dispatch seam is `CanvasView.tsx:409`**, today the literal `<TerminalPane id={n.id} />` inside a body box `{ position:'absolute', top:HEADER_H, left:0, right:0, bottom:0 }` (line 408). The header `<div>` (`HEADER_H=26`) carries `startDrag` (lines 405-407).

**The F2 tween mirror.** `applyFrame` (`CanvasView.tsx:140-153`) writes `world.style.transform` + grid `backgroundPosition` each rAF from the **same** `worldContainerTransform`, with no React re-render. **Any node kind whose on-screen position is computed outside the CSS-transformed DOM (i.e. a native overlay) MUST recompute/push its rect from BOTH `CanvasView.tsx:345` and `applyFrame` 140-153**, or it lags the DOM during a focal-zoom tween.

`TerminalPane` is `memo`'d on `id` (`TerminalPane.tsx:115`) so it does not reconcile on per-frame camera re-renders. Every new kind's body component MUST mirror this memo-on-stable-props rule.

### A.2 Current node/Scene shape (verbatim) and the discriminated-union change-list

**`CanvasNode` today** (`src/shared/canvas.ts:13-25`) — flat, terminal-only, no `kind`:
```ts
/** A terminal node living at world coordinates on a canvas. */
export type CanvasNode = {
  id: NodeId;
  canvasId: CanvasId;
  x: number; y: number;          // world-space top-left (physical px)
  width: number; height: number; // world-space size
  ptyId: string;                 // the one baked-in terminal field
};
```
`CanvasId`/`NodeId` are bare `string` aliases (`canvas.ts:10-11`). `CanvasState` (`canvas.ts:28-35`): `{ assignments: Record<string,CanvasId>; cameras: Record<CanvasId,Camera>; nodes: Record<NodeId,CanvasNode> }` — **insertion order of `nodes` IS z/paint order** (later key paints on top; see `raiseNode`). `Scene` (`canvas.ts:73-90`): `{ canvas; displays; bezelPx; entered; locked; drag }` — `entered`/`locked`/`drag` are session-only, never persisted. `DragState` (`canvas.ts:66`) = `{ nodeId; grabDX; grabDY }`, kind-agnostic.

**Reducer/actions** (`canvas.ts:103-156`): `CanvasAction = assignMonitor | setCamera | addNode{node} | moveNode{id,x,y} | raiseNode{id} | removeNode{id}`. `applyCanvasAction` is the ONE pure reducer; the **same-reference no-op contract** (no-op returns input ref so the store skips broadcast) is load-bearing and tested.

**Precise change-list:**

| File | Change |
|---|---|
| `src/shared/canvas.ts:13-25` | **Split flat type → discriminated union.** Add `export type NodeKind = 'terminal'\|'browser'\|'files'\|'editor';`. Extract `BaseNode = { id, canvasId, x, y, width, height }` (the six fields read by `viewForDisplay`/`minimapRects`/`moveNode`/`raiseNode`). `TerminalNode = BaseNode & { kind:'terminal'; ptyId:string }` — **`ptyId` MOVES out of base into the terminal variant only**. `BrowserNode = BaseNode & { kind:'browser'; url:string }`, `FilesNode = BaseNode & { kind:'files'; cwd:string }`, `EditorNode = BaseNode & { kind:'editor'; path?:string }` (exact extra fields a design-phase call; each variant carries only its own resource handle). `export type CanvasNode = TerminalNode\|BrowserNode\|FilesNode\|EditorNode;` |
| `src/shared/canvas.ts:116-156` | **Reducer needs NO change.** `moveNode`'s `{ ...node, x, y }` (line 133), `raiseNode` reinsert-by-key, `removeNode` delete all operate on base fields and preserve discriminant + variant fields. `addNode` stores the union as-is. (VERIFY: TS still narrows `{...node,x,y}` to the union — it does, `node:CanvasNode`.) |
| `src/shared/canvas.ts:159-248` | `viewForDisplay`/`minimapRects`/`DisplayView`/`MinimapRects` need **NO change** — they read only base geometry+id, kind-agnostic for free. |
| `src/shared/types.ts:112-140` | `MosaicApi` gains `browser`/`files`/`editor` sub-objects mirroring the `pty` block; add channel groups (`BrowserChannel` etc., §A.5). **Every new payload runtime-validated** (doctrine #7 — gap, see §A.5). |
| `src/main/canvas-store.ts` | **NO change.** Store is kind-agnostic (zero reads of `ptyId`/node fields; delegates to reducer). |
| `src/main/index.ts:59-74` | `seedNodes` literal gains `kind:'terminal'` (keeps `ptyId:id`). Idempotency guard `term-${d.id}` (lines 45,60). |
| `src/main/index.ts:188` | Generalize central reap: also `destroyAll()` WebContentsView/file-watcher/editor managers at `before-quit`. |
| `src/main/index.ts:153-156` | If nodes become persisted (§A.3), `addNode`/`moveNode`/`removeNode`/`raiseNode` must trigger a debounced save (today persists only `assignMonitor`/`setCamera`). |
| `src/renderer/canvas/CanvasView.tsx:224-240` | `spawnTerminal` → generalized `spawn(kind)` building the right variant; add `kind:'terminal'`. `AddMenu.tsx:10-20,35-36` is already built to grow (`AddMenuItem[]` with per-item `onPick`). |
| `src/renderer/canvas/CanvasView.tsx:409` | Replace literal `<TerminalPane id={n.id}/>` with **per-`node.kind` dispatch** (registry). Each kind's body fills 100%×100%, reads ONLY `id`, is `memo`'d. |

**Baked-in terminal assumptions to excise:** `ptyId:string` non-optional (`canvas.ts:24`); `ptyId:id` literals (`index.ts:72`, `CanvasView.tsx:236`); `term-` prefix + guard (`index.ts:45,60`); "A terminal node" docstring (`canvas.ts:13`); test factories hardcoding `ptyId:id` (`tests/unit/canvas-reducer.test.ts:10-18`).

### A.3 Persistence VERSION + migration plan

**Current state.** `const VERSION = 1;` (`src/main/persistence.ts:5`, module-private). `PersistedLayout = { version; assignmentsByFingerprint: Record<string,string>; cameras: Record<string,Camera> }` (`persistence.ts:12-18`) — **nodes are NOT persisted at all**; they are re-seeded each launch by `seedNodes` (confirmed `index.ts:134` comment). So an existing `layout.json` has **no node data on disk to migrate** — "old untyped nodes" exist only in memory at runtime.

**`loadLayout` is reject-on-mismatch, NOT a migration ladder** (`persistence.ts:53-75`): `if (data.version === VERSION && data.assignmentsByFingerprint && typeof … === 'object')` accepts; otherwise `console.warn('…unrecognized version/shape'); return null` (lines 69-72). **Any `version !== 1` → `null` = fresh start.** A `version:0` file → null is the exact test codifying this (`tests/unit/persistence.test.ts:70-74`). `saveLayout` writes atomically (temp + `renameSync`, lines 79-84), always stamping `VERSION`. Fingerprint indirection (`toFingerprintAssignments`/`fromFingerprintAssignments`, lines 21-50) is unaffected.

**Migration plan — two concerns:**
1. **In-memory untyped → typed (always needed): a CODE migration, not data.** Default every node constructor to `kind:'terminal'` (`index.ts:64-73`, `CanvasView.tsx:229-237`). Any node read without `kind` → coerce to `'terminal'`.
2. **If v-next ALSO persists nodes (likely — browser/editor carry expensive restorable state):** bump `VERSION → 2`; add `nodes` to `PersistedLayout`. **Replace reject-on-mismatch with a per-version ladder** in `loadLayout`:
   - `version === 1`: **ACCEPT** (do NOT return null — that wipes every existing user's assignments+cameras), default `nodes` to `[]`/re-seed, treat legacy node missing `kind` as `'terminal'`.
   - `version === 2`: read typed union; coerce missing/unknown `kind → 'terminal'` (fail-soft but `console.warn`, never silent); strip `ptyId` from non-terminal variants on read.

**This is the load-bearing back-compat fix:** the current `if (data.version === VERSION …)` + `return null` MUST become a version branch or every v1 user loses their layout on upgrade. Gated by the SPEC "Ask first … changing the persisted-assignment format" boundary (`SPEC.md:266`) — **flag for design**, the master prompt relaxed only the *deps* clause, not this one.

**Test requirement (doctrine #1):** a v1→v2 migration test must load a **static v1 fixture string** and assert a **hand-computed absolute** v2 object — e.g. a node literal lacking `kind` loads with `.kind==='terminal'` AND exact `.ptyId`, with assignments/cameras intact. A v2 save→load round-trip proves self-consistency only, NOT that v1 data survives. The existing `version:0→null` test (`persistence.test.ts:70-74`) **must be rewritten** once the ladder exists.

### A.4 Lifecycle template (PtyManager) to copy for owned nodes

`src/main/pty-manager.ts` — Electron-free (unit-testable, doctrine #3), keyed by **node id** (`#ptys = new Map<string,IPty>()`, line 22). The id IS the entity key; `index.ts:72` seeds `ptyId:id`.

| Operation | PtyManager method | Idempotency rule | WebContentsViewManager analog |
|---|---|---|---|
| create | `spawn(req)` (`:35-52`) | **first line `if (this.#ptys.has(req.id)) return;`** | `create(req)`: `if (#views.has(req.id)) return;` build view w/ guest security (§A.5), wire `did-navigate`/`page-title-updated`/`did-finish-load` → broadcast, `loadURL(validatedUrl)` |
| mutate | `write`/`resize` (`:55-72`) | **benign race: warn on unknown id, never throw** | `navigate(id,url)` / `setBounds(id,rect)` — same unknown-id warn+return |
| destroy one | `kill(id)` (`:75-80`) | `if (!pty) return` no-op | `destroy(id)`: detach from contentView + `webContents.close()`; **called ONLY on explicit `removeNode`, never on unmount** |
| reap all | `killAll()` (`:83-86`) | iterate + clear | `destroyAll()` — wired ONCE next to `ptyManager.killAll()` at `index.ts:188` |

`spawn` self-removes on natural exit (`#ptys.delete(req.id)` in `onExit`, `:48`). **Survives unmount:** the renderer unmount cleanup (`TerminalPane.tsx:95-104`) tears down ONLY renderer objects (`ResizeObserver`, keystroke sub, xterm) and **never calls any kill** — comment: "Don't kill the PTY when a pane unmounts (reassignment, window close, panned out of view)… reaped by killAll on quit." `kill(id)` exists but has **no unmount caller**. Central reap is the ONLY reap, at `before-quit` (`index.ts:185-191`).

The same three-method skeleton (idempotent create / benign-race mutate / `destroy`+`destroyAll`, survives unmount) is the template for **file-browser** (manager holding a watched-directory handle / `FSWatcher`) and **Monaco editor** (manager holding the open-file handle + `ITextModel` dirty state — the model MUST survive unmount or unsaved edits are silently lost).

**Renderer hook template** `src/renderer/terminal/usePty.ts`: subscribe to global push channels filtered by `id` (`if (msg.id === id)`, `:26-37`); hold handlers in a **ref** so re-renders never re-subscribe (effect deps `[id]` only, `:21-24`); return imperative controls `useMemo([id])` injecting `id` into payloads (`:39-46`). **Seed-from-fetch must LOSE to a live push** (doctrine #7): new browser/files/editor hooks (which DO have fetchable state — URL, dir listing, file contents) must guard so a late `getState`/`readFile`/`readDir` resolution can NOT clobber a newer push.

### A.5 IPC + security template every new node must follow

**Security config** — the single frozen object (`src/main/window-manager.ts:19-24`), applied at every window (`:101-107`):
```ts
const SECURE_WEB_PREFERENCES = {
  preload: PRELOAD_PATH,
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
} as const;
```
Preload exposes **only** the typed `mosaic` API over `contextBridge`, never raw `ipcRenderer` (`src/preload/index.ts:1-19`; `on` returns a real `removeListener` unsubscribe).

**IPC contract pattern** (`src/shared/types.ts` is the ONE contract both ends import): channel names are `'domain:verb'` in `as const` objects (`PtyChannel` `:23-34`, `CanvasChannel` `:92-105`), each with a derived union (`PtyChannelName = (typeof PtyChannel)[keyof typeof PtyChannel]`). Two shapes: **invoke↔handle** (request/response, e.g. `Spawn`) and **send↔on + `webContents.send`→`onData`** (fire-and-forget + push). Registration in `src/main/ipc.ts` (`registerPtyIpc` constructs the manager wired to a `broadcast` sink, binds channels, returns the manager for central reap). **Broadcast fans to ALL windows; each renderer filters by id** (`ipc.ts:13-17`) because a node can straddle a seam (doctrine #6).

**Error propagation (doctrine #7):** spawn uses `.handle` so a sync throw rejects the renderer `invoke` (surfaces in the pane). The ONE tolerated swallow is late `write`/`resize` after exit (`console.warn` + return, "benign race").

**TWO CRITICAL GAPS the new kinds MUST close (absent from the PTY template):**
1. **ZERO runtime IPC payload validation today** — every handler casts via TS annotation only (`(_event, req: PtySpawnRequest)`), erased at runtime. The prompt mandates **every new IPC payload be validated** at the boundary. No validator exists (no zod, no guards — grep-confirmed).
2. **ZERO guest-web-view navigation/popup guards** — no `setWindowOpenHandler`, no `will-navigate` anywhere.

**Guest WebContentsView security (load-bearing — the existing config covers only the trusted Mosaic renderer, NOT untrusted guest pages):** `contextIsolation:true`, `sandbox:true`, `nodeIntegration:false`, `nodeIntegrationInSubFrames:false`; **NO `mosaic` preload on the guest** (never give guest the `window.mosaic` bridge); keep `webSecurity:true`; `view.webContents.setWindowOpenHandler(() => ({ action:'deny' }))`; a `will-navigate` guard; validate every navigate payload to `http://`/`https://` (reject `file://`, `javascript:`, etc.) before `loadURL`.

**Example new channel block** (mirror `PtyChannel`, register like `registerPtyIpc`, manager keyed by node id, return for central reap):
```ts
export const BrowserChannel = {
  Create:'browser:create', Navigate:'browser:navigate',
  SetBounds:'browser:set-bounds', Destroy:'browser:destroy', State:'browser:state',
} as const;
export type BrowserCreateRequest = { id: NodeId; url: string };
export type BrowserState = { id: NodeId; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean };
```
`Files`: `files:read-dir` (invoke → `DirEntry[]`), `files:read-file`, `files:watch`/`files:changed` (push) — every path validated + confined. `Editor`: `editor:open` (invoke → text+language), `editor:save`, `editor:changed` (push) — validate path + content. **Attach point** for a browser view: each per-monitor `BrowserWindow` (`window-manager.ts:100-119`) via `win.contentView.addChildView(view)` + `view.setBounds()` in **window-content DIP px** computed from the canonical transform; a seam-straddling node's `WebContents` is created ONCE (keyed by node id) but added to BOTH host windows' `contentView`.

---

## B. Inherited guardrails most at risk from the new node kinds

The transform-vs-overlay tension (below, per kind) is the sharpest design conflict and must be resolved before build, not hand-waved.

### Browser node (WebContentsView) — highest risk; touches every doctrine pillar

| Rank | Guardrail (lesson) | Failure mode it prevents | Design rule that neutralizes it |
|---|---|---|---|
| 1 | **#4/#7 lifecycle → entity not mount** | Keying the view to a React pane mount → monitor reassignment/unmount destroys the view, losing live page (logged-in session, in-progress form) — a re-run of the PTY data-loss bug. | Idempotent `create` keyed to **node id**; never destroy on unmount; central `destroyAll` at quit. Survives reassignment, re-attaches bounds to new host window. |
| 2 | **#6 cross-window hand-off** (worse than terminal) | (a) the node-drag hand-off must re-parent/move the native view across the seam; (b) the view's OWN pointer/keyboard events live inside the native view and **do not propagate to the canvas at all** — Shift+drag-pan and Ctrl+click focal-zoom over a browser node get swallowed (xterm solves this in DOM; a native view gives the canvas no interception layer). | World-space `scene.drag` broadcast drives the view too; enumerate ALL end-paths idempotently; reserve gesture zones OR detach/hide the view during canvas gestures and re-show on settle. |
| 3 | **#1/#2 ONE canonical transform** (in tension) | A `WebContentsView` is positioned by `setBounds` in host-window DIP px, NOT the CSS transform, and **cannot be CSS-`scale`d**. An ad-hoc screen-coord formula reintroduces zoom-drift (#1) + wrong size on 125% (#2). | Compute `setBounds` from the SAME pure `worldContainerTransform` evaluated in main (export the pure geometry; never hand-roll). Map zoom to bounds size + the view's own content-zoom factor without double-applying `scaleFactor`. Push rect from BOTH transform sites (`CanvasView.tsx:345` and `applyFrame`). |
| 4 | **#13 full-bleed / pointer-transparency** | A native view is **always opaque, always pointer-opaque, always z-above renderer DOM** — it covers canvas pan/spawn/drag affordances (un-fixable instrument-bar bug) and occludes renderer chrome (instrument bar, minimap, focal-zoom affordances). | Reserve canvas-gesture zones the view must not cover, OR detach/hide during gestures, OR route gestures via a thin always-on-top transparent renderer layer — each a NEW end-path (#6) + off-identity test surface. |
| 5 | **#5 stable global frame** | Bounds computed from a per-group anchor → the browser pane jumps when an unrelated monitor is reassigned. | Bounds derive from `groupByCanvas`'s single global anchor (`geometry.ts:430`), pushed over IPC; renderer transform and main `setBounds` read identical inputs. |
| — | **Security (invariant 7)** | A view loading arbitrary web content is where `contextIsolation`/`sandbox`/`nodeIntegration` + payload validation are existential. | Full guest config + nav/popup guards + validate every navigate to http/https (§A.5). |

### File-browser node — mostly renderer-DOM; lighter, two real risks

| Rank | Guardrail (lesson) | Failure mode | Design rule |
|---|---|---|---|
| 1 | **Security/IPC (invariant 7)** | Every FS listing/read crosses IPC from a sandboxed renderer to main → path-traversal / unvalidated path payloads / swallowed `fs` errors. | Validate + confine every path payload; never swallow `fs` errors. |
| 2 | **#4/#7 lifecycle** (moderate) | A live `fs.watch`/`FSWatcher` keyed to the mount → orphaned watchers leak; remount double-watches. | If it holds a live handle, key to node id with central reap. Pure stateless render-on-demand DOM avoids the bite entirely. |
| 3 | **#13 / #6 pointer precedence** (moderate) | Its own scroll/click/keyboard region eats canvas Shift+drag-pan / the view-lock master gate. | Let Shift+drag-pan and the lock gate pass through (capture-phase precedence) while still scrolling internally. |
| — | **#1/#2 transform** | Minimal — rides the canonical CSS transform like the terminal; no native bounds. **The SAFE kind w.r.t. transform.** | — |

### Monaco editor node — renderer-DOM, but self-managed layout + unsaved state

| Rank | Guardrail (lesson) | Failure mode | Design rule |
|---|---|---|---|
| 1 | **#4/#7 lifecycle / unsaved state** (high) | The `ITextModel` (buffer + undo + dirty edits) keyed to the mount → reassignment **silently discards unsaved edits** — strictly worse than the PTY bug (user keystrokes, not a respawnable shell). | Key the **model** to node id; survive unmount; dispose the editor *view* but keep the model. |
| 2 | **#1/#2 transform** (moderate) | Monaco measures the DOM and is fragile under an ancestor CSS `transform: scale()`: hit-testing/cursor/`editor.layout()` desync from visual zoom → at zoom≠1 clicks land on the wrong character (classic off-identity bug, invisible at zoom===1). | Reconcile Monaco's `layout()` with the canonical zoom; test at zoom ∈ {0.5,2}. |
| 3 | **#13 / #6 pointer** (moderate) | Monaco greedily captures keyboard/pointer → swallows Shift+drag-pan / lock gate; its widgets get eaten by floating chrome. | Capture-phase precedence both directions. |
| 4 | **#15 packaging** (minor-mod) | Monaco is large + ships workers → must bundle into the renderer (`devDependencies` per #15), not bloat `app.asar`/mis-externalize; workers must resolve under the packaged path (re-run packaged check). | — |

**The transform-vs-overlay tension, stated explicitly:** doctrine #1/#2 says "ONE canonical transform, never a second convention," but a `WebContentsView` is positioned by a second mechanism (`setBounds` in DIP, in a different process) and cannot be CSS-transformed. **The doctrine survives ONLY if main's `setBounds` derives from the SAME pure `worldContainerTransform` (exported from `geometry.ts`, table-tested off-identity), not a parallel hand-rolled screen-coord formula.** Two processes must agree on pan/zoom/offset every frame (single-source broadcast, mirroring `CanvasStore`'s injected sink) or the native view drifts from its chrome — a live-action #1.

---

## C. Open todo.md / plan items that intersect the new work

| Open item (status) | File:line | How it touches the M5.x spine |
|---|---|---|
| **Cross-window drag-handoff e2e** — `[ ]` OPEN, deferred (needs a `scene.drag` diag seam; `__canvasState` exposes `scene.canvas` only) | `todo.md:247-249` | Browser/Monaco/file nodes are all draggable; this e2e gap covers every kind and is the exact seam-handoff path a `WebContentsView` (an OS-level overlay, not a DOM child) stresses hardest. Closing it is a prerequisite for the browser-node drag DoD. |
| **Broader 2D mixed-DPI tests** — `[ ]` OPEN (still open: 3+ DPIs in L/T arrangements, diagonal-only adjacency, both-axis overlap) | `todo.md:233-234` | New kinds must render at correct physical size on these rigs; geometry is shared, so closing this hardens all kinds. The native-overlay deskX/physWidth invariant (§E) extends exactly this surface. |
| **Vertical-seam bezel** — `[ ]` OPEN (`bezelGapBefore` applies x-axis seams only; ⚑ decide if y-axis bezel wanted now bezel default is 0) | `todo.md:230-232` | Affects where any node lands across a horizontal seam; a browser view straddling a stacked seam inherits this. |
| **⚑ PTY-model reconciliation (M1↔M3)** — `[ ]` OPEN, ⚑ needs Blake's call on explicit-close/cleanup semantics; `PtyManager.kill` kept for this pending decision | `todo.md:222-226,239-241` | Generalizes **directly** to WebContentsView/FSWatcher/Monaco-model lifecycle: the "entity not mount, central reap, unmount never destroys" doctrine is proven for PTY but explicit-close semantics are unresolved — **resolve once for all owned kinds** in the spec. |
| **Persistence versioning / typed-node fields** — NO existing open item (a GAP the spine creates) | — (see §A.3) | Persisting browser URL / file path / editor doc is net-new → `PersistedLayout` shape change → VERSION 1→2 + migration ladder. Trips the "Ask first … persisted-assignment format" + "Ask first … IPC contract shape" boundaries (`SPEC.md:266`) — flag for design. |
| **WindowManager.sync recreate-branch unit test** — `[ ]` OPEN, deferred (needs a `BrowserWindow` factory injected) | `todo.md:242-245` | Relevant if WebContentsView attachment wires through `WindowManager`. |

Lower-relevance open nits (listed for completeness, do not block M5): surface `ALWAYS_SHOW_LAUNCH` (`todo.md:235-236`), PTY real-shell test flakes under load (`:270-272`), minimap rect stale on bare resize (`:273-275`), camera-tween cancel-ordering test (`:277-279`). **Already CLOSED — do not re-open:** owner/mirror retirement (`:237-238`), diagnostic overlay removal (`:250-252`), non-1-scaleFactor overlay guards for Minimap+AddMenu (`:261-268`, 56/56 green).

**Milestone position:** latest completed = **M4** (`SPEC.md:4`, `plan.md:3`). Highest task numbers exhausted: T3.8 (`todo.md:159`), T4.3. **The typed-node spine slots in as M5.x** — confirmed correct, there is no existing M5.

---

## D. Architecture-fork brief for the Phase 1 design panel

**Source:** `tasks/vnext-master-prompt.md:139-150`. ONE real fork for how owned-node content renders on the mixed-DPI multi-monitor canvas.

**Option (a) — Native-overlay nodes (`WebContentsView` per node).** Each node is a real `WebContentsView` positioned/zoomed by **main** to track its on-screen rect (world rect → CSS rect via `worldContainerTransform` with the window's `physicalOffset`/`scaleFactor`).
- Pros: interactive **immediately**; real browser/Monaco/web content with native popups, IME, focus; lowest implementation risk; reuses the existing per-window transform directly.
- Known caveats (`vnext-master-prompt.md:142-144`): **not DOM-composited** — **axis-aligned only** (pan + uniform zoom; **no rotate**); **overlays rather than composites** with canvas content (z-order/blending is a stacking problem, not true compositing).

**Option (b) — Offscreen shared-texture compositor.** One renderer per monitor running a **single WebGL/WebGPU context**; each node is a **textured quad** fed by Electron **shared-texture OSR**.
- Pros: **fully transformable** (rotate, non-axis-aligned, free composite); **dissolves the ~16-WebGL-context cap** (one context for all nodes); true compositing into the scene.
- Known caveats (`vnext-master-prompt.md:145-146`): **OSR does not compose popups** (browser dropdowns/autocomplete/native popups render outside the captured surface and won't appear); **more work** (OSR plumbing, texture lifecycle, input re-synthesis, IME).

**Scoring axes (`vnext-master-prompt.md:148`):** interactivity fidelity · fit with the mixed-DPI transform · popup/IME behavior · risk · reuse. The spec must **recommend one, justify it, record the decision**, and keep the node-render interface abstract enough that the fork is reversible.

**Prompt's default lean (a spike decides, NOT a decision):** "start nodes on **(a)**, design the node-render interface so a node can later move to **(b)** without touching the canvas — but let the spike decide" (`vnext-master-prompt.md:150`). Binding on either choice: both render through the ONE canonical transform `css = ((world−pan)·zoom − physicalOffset)/scaleFactor` and lifecycle the resource by **node id** (idempotent spawn + central reap; unmount never destroys).

**The two refuted traps — write as verbatim NON-GOALS** (`vnext-master-prompt.md:242-243`, restated `:56`; these are `NEVER` guardrails):
- **Refuted trap A — `SetParent` reparenting of foreign apps as a foundation.** Win32 `SetParent` to reparent a foreign top-level HWND into a Mosaic window as the embedding foundation. **Out of scope and known-broken on Windows:** DPI/rescale, focus/activation, message-loop ownership, modal dialogs, DWM composition all break or leak. NOT a foundation.
- **Refuted trap B — mirror-a-window + synthetic-input.** Screen-capture a foreign window to a texture and drive it by **injecting synthetic mouse/keyboard events** at the captured window. Out of scope and known-broken: unreliable across DPI/focus/elevation, racy, a security/UX hazard. (Passive Tier-2 *mirroring without* synthetic input may be revisited later via a native capture sidecar — but the **mirror+synthetic-input interactivity hack is permanently refuted**, distinct from the deferred passive-mirror tier.)

These anchor the **owned-node (Tier-1)** choice: "interactively embedding *foreign* OS apps is unsolved on Windows — but *owned* nodes are fully solved today" (`vnext-master-prompt.md:28-30`). This run is Tier-1 ONLY: pure TS/Electron, no Rust, no native capture sidecar (that is the deferred Tier-2 "mirror foreign apps" run, `:25,31`).

**e2e / DPI-invariant extension requirements for new node kinds** (see §E for the exact assertions): (1) seed one node of each kind at a known world point per window with a stable `[data-node-id]` selector; (2) re-run the deskX/physWidth invariant per kind; (3) **critical for option (a):** a native `WebContentsView` is positioned BY MAIN, so `boundingBox()` on a `[data-node-id]` placeholder measures the DOM stand-in, NOT the actual overlay — the extended test MUST assert the **main-computed overlay bounds** (a new diag seam, e.g. `__diag().overlayBounds[nodeId]`, or an IPC query) collapse onto the same desk line. **This is the single most important harness change the new kinds force.** (4) parameterize off identity to `zoom ∈ {0.5,1,2}` with `offset ≠ 0` (`vnext-master-prompt.md:193-194,225-227`); today the invariant pins only `zoom:1`.

**Standalone research file: DOES NOT EXIST.** `tasks/` contains exactly `lessons.md`, `plan.md`, `todo.md`, `vnext-master-prompt.md` (verified). The "OS-reflection research output" cited at `vnext-master-prompt.md:28,75` is **not a discrete document** — the four-tier model and refuted-trap reasoning survive ONLY as directives inside `vnext-master-prompt.md`. **GAP to flag: the Phase-1 spec must author the four-tier model + refuted-trap rationale into `SPEC.md` from the master prompt, since no source research doc backs them.** Only Tier-1 (owned, this run) and Tier-2 (mirror, deferred) are explicitly named; Tier-3/Tier-4 definitions are NOT recoverable from the repo (plausibly the two refuted traps themselves).

---

## E. Gate suite & house conventions quick-reference

**Gate commands (`npm run typecheck && npm run lint && npm test` green before EVERY commit; geometry kept pure; adversarial review on every non-trivial subsystem before "done"):** `plan.md:98-109`, `SPEC.md:260-264`. e2e (`tests/e2e`, Playwright) launches the **built** `out/main/index.js` — the build must run before e2e; runs serial (`workers:1`, `fullyParallel:false`, `timeout:60_000`).

**SPEC Boundaries — verbatim** (`SPEC.md:260-269`):
> - **Always:** run typecheck + lint + unit tests (esp. geometry) before commit; keep the IPC message types in `shared/types.ts` as the one contract both sides import; treat `geometry.ts` as pure (no Electron imports).
> - **Ask first:** adding deps beyond the stack above; changing the IPC contract shape; changing the persisted-assignment format; packaging/code-signing config.
> - **Never:** commit secrets; enable `nodeIntegration` or disable `contextIsolation` in the renderer (terminals run arbitrary commands — keep the sandbox); swallow PTY/IPC errors; remove a failing test without approval.

(VERIFY for design: the master prompt relaxed ONLY the *deps* "Ask first" clause to necessity-check-then-add; the **IPC-contract-shape** and **persisted-format** "Ask first" gates are NOT relaxed by the prompt — the new node channels + VERSION bump trip both. Flag explicitly.)

**House task format — verbatim example** (`todo.md:141-145`; header `todo.md:3-4`: "Each task: **Acceptance** (true when done) · **Verify** (how to confirm) · **Files** (≤5 unless scaffold)"):
```
- [x] **T3.6 — Persistence**
  - Acceptance: success criterion #5 — monitor→canvas assignments (keyed by fingerprint) and
    layout save to JSON in `app.getPath('userData')` and restore on launch.
  - Verify: assign monitors, restart the app, confirm assignments restored.
  - Files: `src/main/persistence.ts`, `src/main/canvas-store.ts`, `src/main/index.ts`.
```
Rules: checkbox `- [ ]`/`- [x]`; bold id `**T<M>.<n> — Title**`; three sub-bullets **Acceptance** / **Verify** / **Files** in order; Acceptance routinely cites "success criterion #N"; Files lists backtick'd paths, **≤5** (the `≤` glyph). Tasks grouped under `## M<n> — <name> (discipline note)` headers; milestones close with a `> **CHECKPOINT X**` blockquote. Tasks are **vertical** — "cuts through the whole stack to a runnable increment rather than building a horizontal layer" (`plan.md:57-61`).

**SPEC numbered-success-criteria style** (`SPEC.md:271-292`, header `## Success Criteria (specific, testable)`): a numbered list, each item a **bold lead label + colon** then a concrete testable assertion, frequently citing the constant/file + a green-suite condition. The six existing: **1. Geometry (unit)**, **2. Pinning**, **3. Terminal (fully interactive)**, **4. Spanning**, **5. Persistence**, **6. Sync**. Example to mirror (`SPEC.md:291`): "**5. Persistence:** monitor→canvas assignments survive an app restart via fingerprint." New browser/files/editor criteria must match this shape (e.g. "**7. Browser node:** a WebContentsView keyed to node id survives monitor reassignment with its page state intact").

**Off-identity + absolute-output test rule (doctrine #1, named/enforced in `tests/unit/geometry.test.ts`):** vary ≥2 non-identity params (zoom≠1, scaleFactor≠1, offset≠{0,0}) in ONE assertion and assert ≥1 absolute hand-computed output; round-trips prove self-consistency, NOT correctness; use the `MOSAIC_FAKE_DISPLAYS` injection seam so it runs in CI. **Concrete example — the "zoom-bug guard"** (`geometry.test.ts:507-524`):
```ts
const offset = { x: 1920, y: 0 };
const sf = 1.25;
const t2 = worldContainerTransform({ panX: 40, panY: 20, zoom: 2 }, offset, sf);
expect(t2.scale).toBeCloseTo(1.6, 9);          // 2 / 1.25
expect(t2.translateX).toBeCloseTo(-1600, 9);   // (−40·2 − 1920) / 1.25
expect(1000 * t2.scale + t2.translateX).toBeCloseTo(0, 9); // world 1000 → CSS 0
```
"A regression that (re)scaled the physical offset by zoom would change translateX and fail here — the exact bug the round-trips missed." For new node kinds, the analogous assertion computes the **native-overlay `setBounds` px** from world rect + non-identity zoom AND scaleFactor AND offset and asserts the absolute hand-computed result (e.g. `add-menu.spec.ts`/`dpi-alignment.spec.ts` require the DPI-correct and sf-dropped landings be `>50px`/`>4px` apart so a dropped `/scaleFactor` can't pass).

**Key e2e harness facts:** fresh isolated `userData` per test via `mkdtempSync` (persistence restore proven by relaunching the SAME dir); enter via `page.getByRole('button',{name:/Enter the workspace/}).click()`; rigs injected via `env: { MOSAIC_FAKE_DISPLAYS: JSON.stringify(DISPLAYS) }` consumed at `display-manager.ts:67-68,87-110` (first entry = primary); the real mixed-DPI rig is L 1920@100% / **M 1536@125%=1920 physical (primary)** / R 1920@100% (`dpi-alignment.spec.ts:19-23`); diag seams `window.__canvasState()` (`main.tsx:23`), `window.__diag()` → `{scaleFactor, physicalOffset, camera, innerWidth, innerHeight}` (`CanvasView.tsx:370-379`), `window.__terminals[id]()` (`TerminalPane.tsx:64`).