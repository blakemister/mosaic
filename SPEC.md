# Spec: Mosaic — Multi-Monitor Infinite Canvas for Claude Code

> Product name: **Mosaic** (package `mosaic`; `APP_NAME` in `src/shared/constants.ts`).
> Status: **Implemented through M4** — M3 + T4.1 native chrome + T4.2 launch screen + T4.3 Windows
> installer (NSIS + portable). **UI overhaul (PR #1, merged `1687de4`):** liquid-glass chrome +
> Inter + 6 canvas interactions (ctrl-click focal zoom, shift-drag pan, click-to-raise, minimap,
> view-lock, double-click add-menu) — design rationale in `SPEC-ui-overhaul.md` / `PLAN-ui-overhaul.md`.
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
