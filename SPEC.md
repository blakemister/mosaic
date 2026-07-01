---
type: reference
title: Mosaic — Product Spec
description: The as-built product spec for Mosaic — the multi-monitor infinite-canvas Claude Code workspace and its owned-node model.
visibility: private
up: /_index.md
created: 2026-06-18
updated: 2026-07-01
---
# Spec: Mosaic — Multi-Monitor Infinite Canvas for Claude Code

> Product name: **Mosaic** (package `mosaic`; `APP_NAME` in `src/shared/constants.ts`).
> Status: **Implemented through M4** — M3 + T4.1 native chrome + T4.2 launch screen + T4.3 Windows
> installer (NSIS + portable). **UI overhaul (PR #1, merged `1687de4`):** liquid-glass chrome +
> Inter + 6 canvas interactions (ctrl-click focal zoom, shift-drag pan, click-to-raise, minimap,
> view-lock, double-click add-menu) — design rationale in `SPEC-ui-overhaul.md` / `PLAN-ui-overhaul.md`.
> **v-next (IMPLEMENTED on `feat/vnext-tier1`):** a generic typed-node model + three first-class
> **owned** interactive node kinds — a browser node (`WebContentsView` overlay), a file-browser node
> (realpath-confined), and a Monaco editor node — on the same mixed-DPI canvas; the terminal is now one
> `kind` among several, behind a versioned (1→2) persistence migration. See **"v-next: Owned Nodes
> (Tier-1)"** below; design-panel + spike rationale in `tasks/vnext-decision.md`, new bug-classes in
> `tasks/lessons.md` #17–#28. **Post-v-next UI-gap closures (this branch):** node + canvas removal
> (✕ affordances + main-side resource teardown), minimap click-to-recenter, editor Ctrl+S save-to-disk,
> and browser nav chrome (address bar + back/forward/reload + loading) — `tasks/vnext-ui-gap-roadmap.md`.
> (Deferred: browser gesture pass-through — see `tasks/todo.md`.)
> Living document — reconciled to the code at each post-mortem; see `tasks/lessons.md` for the gotchas
> log and the git log for fix rationale.

## Objective

A native desktop app that turns your monitors into a set of **infinite canvases** hosting
live terminal sessions — primarily **Claude Code CLI** sessions. The defining feature is the
**monitor↔canvas mapping**: you assign each physical monitor to a canvas at runtime, and
monitors sharing a canvas become one continuous plane that content flows across (bezel-aware),
while monitors on separate canvases stay independent.

**User:** Blake — runs many Claude Code sessions across a multi-monitor desk and wants them
laid out on a unified, spatial workspace instead of stacked terminal tabs.

**Success looks like:** Launch the app → every monitor lights up as a pinned canvas viewport →
spawn a terminal, run `claude` in it → drag/pan it around → reassign two monitors to the same
canvas and watch a terminal flow continuously across the bezel seam between them.

### Scope tiers
- **In scope (v1 — the proof):** the multi-monitor engine + **fully interactive terminal panes**
  (a real PTY running `claude` or any shell). You focus a pane, type into it, and use the Claude
  Code CLI exactly as you would in your real terminal — interactive prompt, slash menu, history,
  alt-screen TUIs (vim/htop), resize. It is a terminal emulator, not a read-only log view.
  Getting the terminal right across monitors is how we know the foundation is correct.
- **Maybe later:** render **files** as canvas nodes (preview/edit); render **browsers** as
  canvas nodes (embedded web views); the "Auth sign-in" workflow-pool concept and render
  previews from the design.

#### Future work (out of scope for v1 — needs research before speccing)
Captured so it isn't lost; each needs design/research first:
- **Node resizing model** — how a terminal/node is resized on the canvas: resize handles, live
  reflow + SIGWINCH on resize, min/max sizes, snapping, and whether a node's size is fixed in
  world units or screen pixels. Nodes are a fixed size today; the resize UX and how it interacts
  with zoom and bezel-spanning is open.
- **Browser nodes with responsive presets** — browsers as canvas nodes (see "Maybe later") with
  built-in **desktop / mobile viewport presets**, where the viewport is *also* **fully adjustable**
  (arbitrary width/height, device-emulation style) — not just the presets. How presets and free
  resize coexist, and how a browser node reflows its content, is the question to research.

## The core model (confirmed with user)

Monitors are **viewports**; canvases are the **documents**. A live, reassignable many-to-one map.

- Each physical **monitor** = its own borderless native window, pinned to that monitor's bounds.
- Each **canvas** = an independent infinite plane: nodes (terminals) at world coordinates + one
  shared camera (pan/zoom).
- You **assign** each monitor to a canvas. Reassignable at runtime.
- Monitors sharing a canvas render the **same world**, each offset by its real physical position,
  so a node dragged off one monitor's edge flows onto the adjacent monitor across the bezel.
- Monitors on different canvases are fully independent.

### How it uses the native display layer
1. **Detect:** enumerate all displays on launch and on every hotplug/arrangement change. Each
   display reports `bounds {x,y,w,h}` in the OS virtual-desktop coordinate space, DPI
   `scaleFactor`, rotation, label. That virtual-desktop space *is* the Windows Display Settings
   arrangement — it's how the app knows which monitor is which and where each sits. We read OS
   geometry; we never guess.
2. **One window per monitor:** borderless window sized/positioned to exactly fill each display's
   bounds. Each window renders at its own DPI scale (see #3).
3. **World = PHYSICAL pixels; render `÷ scaleFactor`.** World coordinates are physical px (1 unit
   = 1px on a 100% monitor). A child at world `W` lands at this window's CSS px
   `((W − pan)·zoom − physicalOffset) / scaleFactor`. The camera (pan/zoom) is shared across the
   group in WORLD space; `physicalOffset` is the monitor's PHYSICAL position, subtracted **after**
   zoom (never multiplied by it — a monitor sits at a fixed offset on the desk no matter how the
   canvas is zoomed). The `÷ scaleFactor` converts physical px → this monitor's CSS px, which is
   what makes a continuous plane render at the **same physical size** across mixed-DPI monitors so
   the seams line up. (`worldContainerTransform` + `screenToWorldPoint` inverse, `shared/geometry.ts`.)
   - **Offsets integrate physical widths** — `physicalOffset` is NOT `bounds − anchor`. It
     integrates each DIP segment by the `scaleFactor` of the monitor covering it (`physicalSpan`),
     so a 125%/1536-DIP monitor contributes its true **1920 physical px** to later offsets (all
     scales 1.0 ⇒ plain DIP distance). A perpendicular-axis tie-break handles stacked/2D layouts.
   - **One global frame** — the anchor (leftmost, tie-break topmost) is picked once over **all**
     present displays, not per canvas group, so a monitor's offset depends only on its own physical
     position and reassignment can't slide any other monitor's view.
   - **Worked example** (must hold at *every* zoom; `scaleFactor = 1` here so `÷ scaleFactor` = 1):
     two 1920px monitors, A offset `{0,0}`, B offset `{1920,0}`, camera `{pan:0, zoom:0.5}`. World
     x=3840 lands at A's right edge (`3840·0.5 − 0 = 1920px`) AND B's left edge (`3840·0.5 − 1920
     = 0px`) → contiguous. The WRONG form `−(pan+offset)·zoom` puts world x=3840 at B's left edge
     at `+960px` (so B's screen-left, x=0, instead shows world x=1920 — the region A already shows,
     duplicating terminals) — the zoom-bug (lessons #1).
4. **Bezel default 0 (gapless):** `DEFAULT_BEZEL_PX = 0` (`shared/canvas.ts`) — a perfectly gapless
   plane: no hidden strip, no hop when a node crosses a seam. Raise it to model the physical frame
   gap between screens (NVIDIA-Surround style), hiding a strip "behind" the seam.
5. **Cross-window drag hand-off:** pointer events do NOT cross Electron `BrowserWindow`s, so a node
   drag broadcasts a monitor-independent world-space `DragState` (`scene.drag`); whichever window
   the cursor is physically over drives `moveNode` using its own `physicalOffset`. All end-paths
   (pointerup, button-up off-window in the bezel gap, pointercancel, blur, unmount-while-driving)
   route through `setDrag(null)`. (lessons #6.)
6. **Live reassignment:** changing a monitor's canvas recomputes only which monitors share its
   camera and see its nodes (offsets are stable). The per-monitor canvas picker is the real "1/2/3
   selector"; the native launch screen *is* the control plane.

### Baked-in defaults
- OS arrangement is the source of truth for geometry.
- Monitors get a **stable fingerprint** (label + resolution + position) so assignments survive
  reboot/replug.
- Bezel default is **0 (gapless)**; raise `DEFAULT_BEZEL_PX` to model frame gaps.
- A canvas's pan/zoom is unified across its monitors (that's what "continuous" means).
- A new pane opens a **plain shell** (PowerShell on Windows) — you `cd` and run `claude` yourself.
  No "new Claude pane" launcher in v1. The PTY is **idempotent-spawned** (first window of a canvas
  creates it; others attach to its broadcast output) and a pane **never kills the PTY on unmount**
  — only `killAll` on quit reaps shells, so reassigning a monitor doesn't end its session.

## Tech Stack

- **Shell:** Electron (latest stable). Renderer is web; main process owns OS integration.
- **Language:** TypeScript, strict.
- **Build/dev:** electron-vite (Vite-based dev + HMR). **Packaging:** electron-builder.
- **Renderer UI:** React + TypeScript (swappable; xterm manages its own DOM regardless).
- **Renderer state:** Zustand (a thin store mirroring the main-process canvas state over IPC).
- **Terminal:** `@xterm/xterm` + `fit`/`webgl` addons in the renderer; **`node-pty`** in main
  (ConPTY on Windows) for the actual processes.
- **Displays/windows:** Electron `screen` module + one `BrowserWindow` per display.
- **Geometry engine:** plain, pure TypeScript (no deps) — heavily unit-tested.

## Architecture (main ⇄ preload ⇄ renderer)

- **Main process**
  - `DisplayManager` — enumerate displays, fingerprint them, watch `display-added` /
    `display-removed` / `display-metrics-changed`. `MOSAIC_FAKE_DISPLAYS` (env, JSON) injects a
    synthetic layout for tests.
  - `WindowManager` — create/destroy one `BrowserWindow` per display; keep each pinned to its
    bounds across arrangement changes.
  - `CanvasStore` — **single source of truth**: canvases, monitor→canvas assignments, nodes
    (world coords), per-canvas camera, plus display geometry, `bezelPx`, the `entered` phase, and
    the active `drag`. Broadcasts the **full `Scene` snapshot** on every change (small enough to
    keep pan/zoom <16ms).
  - `PtyManager` — `spawn` (idempotent) / `write` / `resize` / `kill` / `killAll` `node-pty`
    processes; `spawn(req)` takes `{id, cols, rows, shell?, cwd?}`. Output is fanned out; pane
    close does NOT kill the PTY.
- **Preload** — `createMosaicApi` over a `contextBridge` typed, validated IPC API (contextIsolation
  **on**, nodeIntegration **off**, sandbox **on**).
- **Renderer (per window)** — knows its `displayId`; mirrors the `Scene`; renders the world
  container by `css = ((world − pan)·zoom − physicalOffset) ÷ scaleFactor` — world is PHYSICAL px,
  `physicalOffset` is the monitor's physical position subtracted **after** `zoom` (NEVER multiplied
  by it; at `zoom === 1` the wrong reading is indistinguishable, so tests MUST cover `zoom !== 1`),
  and the whole result is divided by this monitor's `scaleFactor`. A node straddling a seam renders
  in both windows of that canvas. **PTY output is fanned out to ALL windows and filtered by pty id
  in the renderer**; input stays single because only the focused xterm emits keystrokes.

## v-next: Owned Nodes (Tier-1)

Evolve Mosaic from "terminals on a canvas" to a generic **typed-node** workspace with three new
first-class **owned** node kinds. *Owned* = Mosaic renders the content, so each node is fully
interactive with **zero foreign-window tricks**. Pure TypeScript / Electron — **no Rust, no native
addon, no capture sidecar** (that is a later Tier-2 "mirror foreign apps" run). The terminal becomes
one `kind`. (Graduates the "Maybe later: files / browsers as canvas nodes" scope tier above.)

### The generic node model

`CanvasNode` becomes a **discriminated union on `kind`** (`shared/canvas.ts`):

```ts
type NodeKind = 'terminal' | 'browser' | 'files' | 'editor';
type BaseNode = { id; canvasId; x; y; width; height };   // world-space PHYSICAL px — the only fields geometry reads
type CanvasNode =
  | (BaseNode & { kind: 'terminal'; ptyId: string })     // ptyId MOVES out of BaseNode into the terminal variant
  | (BaseNode & { kind: 'browser';  url: string })
  | (BaseNode & { kind: 'files';    cwd: string })
  | (BaseNode & { kind: 'editor';   path?: string });    // path optional ⇒ unsaved scratch buffer
```

The reducer (`applyCanvasAction`), `canvas-store.ts`, and `viewForDisplay`/`minimapRects` operate on
**base fields only** and need no change — they are kind-agnostic for free. The renderer replaces the
single `<TerminalPane>` mount with a `kind → body` registry exhaustive over `NodeKind` (a missing kind
is a compile error). `seedNodes` and the spawn path stamp `kind`.

### Architecture decision — HYBRID (the one real fork, resolved)

Two render strategies were scored by a design panel (3 independent designs + 3 judges) and de-risked
by a throwaway spike. **Decision: HYBRID.**

- **DOM kinds — `terminal`, `files`, `editor`** render as React children of the world container `<div>`
  whose single `transform: translate(tx,ty) scale(s)` is applied **once**. They inherit pan/zoom,
  cross-window drag, the focal-zoom tween, and the DPI-correct landing **for free — zero new transform
  code, zero new off-identity surface.** (Files and editor are trusted, owned, renderer-DOM content.)
- **Native-overlay kind — `browser` only.** An arbitrary cross-origin site **cannot** be `loadURL`'d
  into the trusted sandboxed renderer without destroying `contextIsolation`/`sandbox`/`nodeIntegration`,
  so the browser node is an out-of-process **`WebContentsView`** positioned by **main** via `setBounds`.
  Those bounds are computed by **one pure function** that *applies the same canonical
  `worldContainerTransform`* — never a parallel screen-coord formula (lessons #1/#2):

  ```ts
  // shared/node-overlay.ts — PURE, table-tested off-identity (zoom≠1 ∧ scaleFactor≠1 ∧ offset≠0), absolute output.
  // The header lives INSIDE the scaled container, so its inset scales: headerPx · t.scale (NOT fixed DIP).
  // Round EDGES then derive size (round(x)+round(w) ≠ round(x+w) would open a 1px seam gap).
  overlayBounds(node, camera, physicalOffset, scaleFactor, headerPx) → DipRect   // == WebContentsView.setBounds space
  ```

  The **renderer is the sole evaluator; main is a dumb applier** — main owns no transform math, so the
  two processes cannot drift. Bounds are pushed from **both** camera-write sites (the React render path
  **and** the `applyFrame` rAF tween) through one `pushOverlayBounds` helper, or the overlay lags the
  DOM during a focal-zoom tween. Bounds are owned by the canvas keyed to **node id**, not by the
  placeholder body (an unmounting placeholder must not stop bounds updates).

**Reversibility:** the browser kind's renderer placeholder + `WebContentsViewManager` are the *only*
things a later move to an offscreen **shared-texture compositor (option b)** swaps — `CanvasView`, the
node registry, the three DOM kinds, and the pure `overlayBounds` math are untouched. Pure-(b) is
rejected for v1 (OSR **does not compose popups** — dropdowns/autocomplete/IME — and needs input
re-synthesis); pure-(a) "overlay everything" is rejected (it demotes three working DOM kinds to opaque,
axis-aligned, gesture-swallowing overlays for zero interactivity gain). The spike confirmed on this
build (Electron 42 / Win11): `WebContentsView` + `contentView.addChildView` + integer-DIP `setBounds`
land **exactly** at the transform's prediction including the negative-x seam-straddle, are interactive,
and the guest security guards install cleanly.

### Lifecycle, security & IPC (the owned-node template)

- **Lifecycle keyed to the entity, not the mount** (lessons #7, #23): each kind manages its owned
  resource by **node id**, created on `addNode` and destroyed on explicit **`removeNode`** — **a pane
  unmount (monitor reassignment, pan-out, window close) NEVER destroys it.** The browser `WebContents`
  follows the `PtyManager` shape verbatim (`WebContentsViewManager`: idempotent create, benign-race
  mutate — warn on unknown id, never throw — `destroy(id)` only on `removeNode`, `destroyAll()` once at
  `before-quit`); an explicit node-close `removeNode` tears the node's resource down in main (kill the
  terminal's PTY, destroy the browser view). The file-browser is **stateless** (read-on-demand IPC, no
  `FSWatcher`, nothing to reap). The editor's authoritative `ITextModel` lives **renderer-side** in a
  module-scope map that outlives a pane unmount (buffer + undo survive reassignment within a window) and
  is disposed only when the node is removed, by one module-scope store subscription — never serialized to
  main; unsaved edits reach disk explicitly via Ctrl+S (below), not by auto-persistence.
- **Guest web-view security** (the existing `webPreferences` cover only the *trusted* Mosaic renderer):
  the browser `WebContentsView` gets `contextIsolation:true`, `sandbox:true`, `nodeIntegration:false`,
  **no `mosaic` preload**, `setWindowOpenHandler(() => ({ action:'deny' }))`, `will-navigate` **and**
  `will-redirect` guards, and **every navigate validated to `http(s)`** (reject `file:`/`javascript:`)
  before `loadURL`. All guest views share one isolated session **partition** (`guest:browser`) that
  denies every permission request and blocks downloads (lessons #22).
- **IPC** adds additive `BrowserChannel`/`FilesChannel` blocks mirroring `PtyChannel` exactly
  (`domain:verb` `as const` + derived union, invoke/handle + send/on) in the one contract
  `shared/types.ts` — the editor has **no channel of its own** (it reads AND saves through `FilesChannel`:
  `files:read-file` / `files:write`), and the browser's nav verbs (`browser:go-back`/`-forward`/`reload`/
  `navigate`) steer an existing view by id. The PTY template has **zero runtime payload validation** — the
  new kinds close that gap with **zero-dep hand-written guards** (`shared/ipc-guards.ts`: `assertHttpUrl`,
  `isDipRect`, …, plus `assertConfinedPath` in `main/path-guard.ts` via `fs.realpathSync` real-path
  confinement — lessons #17, NOT a lexical `path.resolve`), themselves pure-unit-tested. **Monaco
  is the one new dependency** (renderer `devDependencies`, workers resolving under the packaged path,
  lesson #15); a schema lib (zod) fails the necessity check.

### Persistence migration (VERSION 1 → 2, never reject)

Before v-next, nodes were re-seeded each launch and not persisted. v-next persists per-kind restorable state
(browser `url`, files `cwd`, editor `path`), so `PersistedLayout` gains `nodes` and `VERSION` bumps to
**2**. `loadLayout` is rewritten from reject-on-mismatch to a **per-version ladder**: a `version === 1`
file is **ACCEPTED** (it must NOT `return null` — that would wipe every existing user's assignments +
cameras), re-seeding/defaulting `nodes` and coercing any node missing `kind → 'terminal'`; `version === 2`
reads the typed union, coercing an unknown `kind → 'terminal'` (fail-soft `console.warn`, never silent).
Proven by an **absolute-output** test that loads a **static v1 fixture string** and asserts a
hand-computed v2 object (not a save→load round-trip). *(This trips the SPEC "Ask first: persisted-format
/ IPC-contract" boundary; for this autonomous run both are decided additively — see `tasks/vnext-decision.md`.)*

### Non-goals (the refuted traps — hard, permanent)

- **No `SetParent` reparenting of foreign apps** as an embedding foundation — known-broken on Windows
  (DPI/rescale, focus/activation, message-loop ownership, modal dialogs, DWM composition all break).
- **No mirror-a-window + synthetic-input** interactivity — permanently refuted (unreliable across
  DPI/focus/elevation, racy, a security/UX hazard). *(A future passive Tier-2 mirror **without**
  synthetic input via a native capture sidecar is a separate, deferred run — not this hack.)*
- **No Rust / native addon / capture sidecar this run.** Tier-1 owns its pixels; nothing embeds,
  mirrors, or captures a foreign OS window.
- **No rotation / non-axis-aligned nodes** — native-overlay (a) is axis-aligned only; free transform is
  the deferred (b) compositor's job.

## Commands

```
Install:    npm install
Dev:        npm run dev          # electron-vite dev, HMR
Typecheck:  npm run typecheck    # tsc --noEmit ×2: tsconfig.node.json (main+preload) + tsconfig.web.json (renderer)
Lint:       npm run lint         # eslint . --ext .ts,.tsx
Test:       npm test             # vitest run (unit suites)
Test watch: npm run test:watch
E2E:        npm run test:e2e     # electron-vite build && playwright test (terminal, canvas-sync, persistence, dpi-alignment)
Build:      npm run build        # electron-vite build
Package:    npm run package      # electron-builder → Windows installer
```

## Project Structure

```
src/
  main/                  → Electron main process
    index.ts             → app bootstrap (seed nodes, restore/persist layout, lifecycle)
    display-manager.ts   → detect + watch displays; MOSAIC_FAKE_DISPLAYS injection
    display-fingerprint.ts → stable label+resolution+position fingerprint
    window-manager.ts    → one BrowserWindow per display, pinning
    window-reconcile.ts  → pure add/remove/move diff of windows vs displays
    canvas-store.ts      → source of truth: canvas + displays + bezel + entered + drag; broadcasts Scene
    pty-manager.ts       → node-pty lifecycle (idempotent spawn / write / resize / kill / killAll)
    persistence.ts       → atomic fingerprint-keyed layout.json read/write
    ipc.ts               → typed IPC handlers (pty, canvas)
  preload/
    index.ts             → contextBridge wiring → window.mosaic
    api.ts               → createMosaicApi(transport) (pure, unit-tested)
  renderer/
    main.tsx             → per-window entry; launch-screen ↔ workspace phase switch
    canvas/CanvasView.tsx, useCamera.ts → world container, pan/zoom, cross-window drag
    terminal/TerminalPane.tsx, usePty.ts → xterm pane + PTY wiring
    launch/LaunchScreen.tsx → native launch/control screen (the control plane)
    shell/TitleBar.tsx, shell/AppBar.tsx → native window chrome: wordmark, live monitor strip, folded-in canvas picker
    styles/theme.ts      → shared design tokens (palette, fonts, channel hues)
    store.ts             → Zustand store mirroring the Scene over IPC
  shared/
    geometry.ts          → PURE world↔screen (physical-px), physicalSpan, grouping, bezel (the crux)
    canvas.ts            → canvas domain: CanvasState reducer, Scene, DragState, viewForDisplay
    types.ts             → Display, IPC channels + payloads, MosaicApi contract
    launch.ts            → pure launch-screen policy (shouldEnterWorkspace)
    constants.ts         → APP_NAME, etc.
tests/
  unit/                  → vitest: geometry, canvas-reducer, canvas-view, fingerprint,
                           persistence, pty-manager, window-reconcile, preload-api, launch
  e2e/                   → playwright-electron: terminal, canvas-sync, persistence, dpi-alignment
SPEC.md  tasks/plan.md  tasks/todo.md  tasks/lessons.md  → living docs (this + plan + tasks + gotchas)
```

## Code Style

Strict TS. `const` + arrow fns, `type` over `interface`, nullish/optional chaining, fail fast.
Geometry is pure and dependency-free so it can be exhaustively tested.

```ts
// shared/geometry.ts — pure, the part we unit-test hardest. World = PHYSICAL px.
export type Bounds = { x: number; y: number; width: number; height: number };
export type Camera = { panX: number; panY: number; zoom: number };
export type ScaledBounds = Bounds & { scaleFactor: number };

/** Physical-px world offset for a monitor within its canvas group: integrates each DIP segment
 *  by the covering monitor's scale (physicalSpan, so a 125% monitor contributes its true physical
 *  width), plus a bezel inset per vertical seam to its left. Anchored over ALL present displays. */
export const monitorWorldOffset = (
  monitor: ScaledBounds,
  anchor: Bounds,
  bezelPx: number,
  group: readonly ScaledBounds[] = [monitor],
): { x: number; y: number } => ({
  // pseudocode — xSpans/ySpans and the per-axis `prefer` range are derived from `group`; see geometry.ts
  x: physicalSpan(anchor.x, monitor.x, xSpans, preferX) + bezelGapBefore(monitor, anchor, group, bezelPx),
  y: physicalSpan(anchor.y, monitor.y, ySpans, preferY),
});

// main/pty-manager.ts — fail fast, never swallow. spawn is idempotent; never killed on unmount.
spawn(req: PtySpawnRequest): void {              // { id, cols, rows, shell?, cwd? }
  if (this.#ptys.has(req.id)) return;            // idempotent: a node's shell outlives any view
  const pty = ptySpawn(req.shell ?? defaultShell(), [], { name: 'xterm-color',
    cols: req.cols, rows: req.rows, cwd: req.cwd, env: process.env });
  pty.onData((data) => this.#onData({ id: req.id, data }));      // fanned out to all windows by id
  pty.onExit(({ exitCode }) => this.#onExit({ id: req.id, exitCode }));
}
```

## Testing Strategy

- **Unit (Vitest) — primary:** `shared/geometry.ts` is pure and is where multi-monitor
  correctness lives — the spanning offset, anchor selection, bezel insets, and the world→screen
  transform get exhaustive table-driven tests over the **cross product** of mock arrangements
  (1/2/3 monitors, mixed DPI, monitor-above, reassignment) **× camera zoom ∈ {0.5, 1, 2}**, with at
  least one cell where `zoom !== 1` AND `offset !== {0,0}` at once. Required invariant: **adjacent
  monitors stay contiguous at every zoom** — a world point on the A|B seam maps to A's right edge
  and B's left edge (exact screen px), asserted **absolutely** (a round-trip is NOT sufficient: a
  wrong-but-invertible map passes its own inverse). Plus `canvas-store` reducer logic.
- **E2E (Playwright + Electron):** smoke — app launches, creates one window per display, spawns a
  PTY pane, echoes input→output; canvas state mirrors main; assignments survive a restart.
- **Mixed-DPI alignment (automated, no hardware):** `MOSAIC_FAKE_DISPLAYS` (env, JSON array, first
  entry primary) injects a synthetic layout so a single-display box can host all N windows.
  `tests/e2e/dpi-alignment.spec.ts` reproduces the real 3-monitor rig (L 1920@100% mounted 283px
  higher, M 1536-DIP@125% = 1920 physical, R 1920@100%) and asserts every world point collapses
  onto one continuous, uniform-physical-size line across the 125% seam (`deskX == worldX`).
- **Manual multi-monitor:** physical hotplug + drag-across on Blake's real rig still gets a
  hands-on pass at checkpoints; most alignment is now reproducible in CI via the injection seam.
- **Post-mortem note:** `bbfefcd` removed the dead `worldToScreen`/`screenToWorld`/`ScreenTransform`
  that still encoded the buggy world-space offset convention; `worldContainerTransform` (+
  `screenToWorldPoint` inverse) is the single canonical transform. Round-trips are insufficient —
  keep the absolute-seam + `zoom ∈ {0.5,1,2}` + `offset ≠ {0,0}` requirement above (lessons #1).
- Tests validate behavior, not coverage padding. No trivial getter tests.

## Boundaries

- **Always:** run typecheck + lint + unit tests (esp. geometry) before commit; keep the IPC
  message types in `shared/types.ts` as the one contract both sides import; treat `geometry.ts`
  as pure (no Electron imports).
- **Ask first:** adding deps beyond the stack above; changing the IPC contract shape; changing the
  persisted-assignment format; packaging/code-signing config.
- **Never:** commit secrets; enable `nodeIntegration` or disable `contextIsolation` in the
  renderer (terminals run arbitrary commands — keep the sandbox); swallow PTY/IPC errors;
  remove a failing test without approval.

## Success Criteria (specific, testable)

1. **Geometry (unit):** for mocked 1/2/3-monitor arrangements (incl. mixed DPI and a monitor
   placed above), the world→screen transform produces correct per-monitor offsets with and without
   bezel, AND keeps adjacent monitors exactly contiguous at `zoom != 1` (no overlap/duplication).
   Green test suite.
2. **Pinning:** on launch the app creates exactly one borderless window filling each detected
   monitor's bounds; hotplugging adds/removes the matching window without restart.
3. **Terminal (fully interactive):** a pane spawns a real PTY; focusing it routes keystrokes to
   that process; running `claude` launches Claude Code and its interactive prompt/slash menu,
   arrow-key history, and alt-screen TUIs (vim/htop) all work; output renders live; resizing the
   pane sends SIGWINCH and reflows (fit addon); copy/paste works. **PTY lifecycle (superseded in
   M3, `f79c381`):** spawn is idempotent and a pane does NOT kill the PTY on unmount — only
   `killAll` on quit reaps shells, so reassigning a monitor keeps its live `claude` session. *(The
   original "closing the pane kills the PTY" wording is intentionally retired; confirm the desired
   explicit-close/cleanup semantics — see `tasks/lessons.md` #7 and the plan's open decisions.)*
4. **Spanning:** two monitors assigned to one canvas let a terminal be dragged continuously across
   the seam — **gapless by default** (`DEFAULT_BEZEL_PX = 0`, no hop); raising `bezelPx`
   reintroduces the mosaic gap. The drag is a broadcast world-space hand-off (pointer events don't
   cross `BrowserWindow`s). Assigning the monitors to different canvases isolates them.
5. **Persistence:** monitor→canvas assignments survive an app restart via fingerprint.
6. **Sync:** pan/zoom on a canvas updates all its monitors together (target <16ms).

### v-next: owned nodes (Tier-1)

7. **Typed node model + migration:** `node.kind ∈ {terminal, browser, files, editor}` is a
   discriminated union (`shared/canvas.ts`) threaded through `canvas-store.ts`, `persistence.ts`, and
   the renderer `kind → body` registry; `ptyId` lives only on the `terminal` variant. The **existing
   terminal e2e stays green unchanged.** `loadLayout` accepts a `VERSION 1` file (does **not**
   `return null`), coerces any node missing `kind` to `'terminal'` with its exact `ptyId`, and
   preserves assignments + cameras — proven by a unit test that loads a **static v1 fixture string**
   and asserts a **hand-computed absolute** v2 object (not a save→load round-trip).
8. **Browser node (native overlay):** a `WebContentsView` keyed to node id loads a real site, is
   interactively usable (click / type / focus register), composes native popups (a `<select>` dropdown
   paints above the canvas), and is positioned by `setBounds` derived from the pure `overlayBounds` (the
   same `worldContainerTransform`). It **pans/zooms with the canvas at `scaleFactor = 1.25`**, tracks the
   focal-zoom tween without lag (pushed from both the React render path and `applyFrame`), and
   **survives monitor reassignment with page state intact** (idempotent create, never killed on
   unmount, central `destroyAll` at quit). A DOM **nav row** above the overlay drives it — back/forward/
   reload + an address bar (`browser:navigate`, http(s)-revalidated) + a real loading spinner — and the
   overlay is inset below the row (`HEADER_H + BROWSER_NAV_H`). Guest security: no `mosaic` preload, deny
   `window.open`, `will-navigate`/`will-redirect` confined to `http(s)`, isolated `guest:browser` session.
9. **File-browser node:** a renderer-DOM tree navigates the real filesystem (every path payload
   `fs.realpathSync`-canonicalised + confined to an allowed root in `main/path-guard.ts`, so a junction
   escaping the root is rejected — lessons #17; `fs` errors propagated not swallowed) and **opens a
   file into an editor node**; it rides the canonical CSS transform like the terminal (no native bounds).
10. **Editor node (Monaco):** edits text and reflows on node resize (`editor.layout()`); the
    `ITextModel` (buffer + undo) is keyed to node id and **survives unmount** (dispose the view, keep the
    model) so monitor reassignment loses no unsaved edits within a window. **Ctrl+S** (the `mosaic.save`
    action) writes the buffer to disk through the confined `files:write` IPC, and a corner dot tracks
    unsaved state via Monaco's `alternativeVersionId`. Clicks land on the correct character at
    `zoom ∈ {0.5, 2}` (Monaco `layout()` reconciled with the canonical zoom — an intra-node reconcile,
    not a second transform). Monaco bundled into the renderer; workers resolve under the packaged path.
11. **Mixed-DPI invariant for new kinds:** `tests/e2e/dpi-alignment.spec.ts` proves every world point of
    every node kind collapses onto one continuous, uniform-physical-size line across the 125% seam at
    `zoom ∈ {0.5, 1, 2}`, `offset ≠ 0`. For the browser node the assertion reads the **main-computed**
    `__diag().overlayBounds[nodeId]` (not the placeholder's `boundingBox()`), and a `scaleFactor`-dropped
    landing is `> 4px` off so a regression cannot pass.

## Resolved decisions

All of the original open questions are settled by shipped code:
1. **Name** — **Mosaic** (`package.json` name `mosaic`; `APP_NAME` in `shared/constants.ts`).
2. **Persistence** — fingerprint-keyed JSON `layout.json` in `app.getPath('userData')`:
   `assignmentsByFingerprint` + per-canvas cameras; atomic temp+rename write; assignments saved
   immediately, cameras debounced 250ms, flushed on quit; merged (not replaced) across sessions so
   an unplugged monitor keeps its mapping; fingerprint collisions warn, never silently drop.
   (`main/persistence.ts`, `main/index.ts`.)
3. **Control plane** — a **native launch/control screen** (`renderer/launch/LaunchScreen.tsx`):
   monitor floor-plan + per-monitor canvas assignment + "Enter the workspace" → the canvas. The
   workspace wordmark reopens it; the shell AppBar's folded-in canvas picker does live reassignment.
4. **First-run default** — all monitors share canvas `'main'` (`DEFAULT_CANVAS`, `ensureAssigned`).
5. **Launch screen** — a **native React rebuild**, not the imported `Multi-Monitor.dc.html`.
   First-run-only behind `ALWAYS_SHOW_LAUNCH` (pure `shouldEnterWorkspace`, `shared/launch.ts`,
   unit-tested both states); entering broadcasts `scene.entered` to every window at once.

Open follow-ups now live in `tasks/todo.md`; the gotchas log is `tasks/lessons.md`.
```
