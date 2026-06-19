# Spec: Mosaic — Multi-Monitor Infinite Canvas for Claude Code

> Working title "Mosaic" (the multi-monitor mosaic concept). Rename freely.
> Status: **Phase 1 — Specify.** Awaiting human approval before Plan/Tasks/Implement.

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
   bounds. DPI handled per-window.
3. **Group → contiguous offset:** for monitors sharing a canvas, pick an anchor (leftmost); each
   window's `physicalOffset` is `(its bounds − anchor bounds)` — a **fixed SCREEN-pixel** position.
   Camera (pan/zoom) is shared across the group in WORLD space; each monitor's offset is applied
   in SCREEN space **after** the zoom (a monitor sits at a fixed pixel offset on the desk no matter
   how the canvas is zoomed). Worked example — must hold at *every* zoom: two 1920px monitors,
   A offset `{0,0}`, B offset `{1920,0}`, camera `{pan:0, zoom:0.5}`. World x=3840 lands at A's
   right edge (`3840·0.5 − 0 = 1920px`) AND B's left edge (`3840·0.5 − 1920 = 0px`) → contiguous.
   The WRONG form `−(pan+offset)·zoom` puts B's left edge at `−960px`, sliding B's view onto A so
   terminals duplicate across monitors. → seamless drag-across, no duplication, at any zoom.
4. **Bezel = mosaic-accurate (default on, toggleable):** between adjacent monitors in a group the
   world advances by `monitor width + ~50px bezel`, hiding a strip "behind" the seam like
   NVIDIA Surround. Toggle to gapless.
5. **Live reassignment:** changing a monitor's canvas recomputes its group/anchor/offset and
   re-renders. The design's "1/2/3 HUD selector" becomes the real per-monitor canvas picker —
   the launch screen *is* the control plane.

### Baked-in defaults
- OS arrangement is the source of truth for geometry.
- Monitors get a **stable fingerprint** (label + resolution + position) so assignments survive
  reboot/replug.
- Mosaic bezels on by default.
- A canvas's pan/zoom is unified across its monitors (that's what "continuous" means).
- A new pane opens a **plain shell** — you `cd` and run `claude` yourself, exactly like your
  terminal. No "new Claude pane" launcher/shortcut in v1.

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
    `display-removed` / `display-metrics-changed`.
  - `WindowManager` — create/destroy one `BrowserWindow` per display; keep each pinned to its
    bounds across arrangement changes.
  - `CanvasStore` — **single source of truth**: canvases, monitor→canvas assignments, nodes
    (world coords), per-canvas camera. Broadcasts diffs to windows.
  - `PtyManager` — spawn/kill `node-pty` processes; pipe data out, accept input in.
- **Preload** — `contextBridge` exposing a typed, validated IPC API (contextIsolation **on**,
  nodeIntegration **off**).
- **Renderer (per window)** — knows its `displayId`; subscribes to its canvas slice; renders the
  world container by `screen = (world − pan) × zoom − physicalOffset` (device px: `÷ scaleFactor`);
  hosts xterm panes. `pan`/`world` are WORLD units (scaled by `zoom`); `physicalOffset` is the
  monitor's FIXED SCREEN-PIXEL position — subtracted **after** `zoom`, NEVER multiplied by it (at
  `zoom === 1` the wrong reading is indistinguishable, so tests MUST cover `zoom !== 1`).
  A node straddling a seam is rendered (clipped) in both windows of that canvas; PTY output is
  broadcast to all the canvas's windows; only the focused window sends input.

## Commands

```
Install:    npm install
Dev:        npm run dev          # electron-vite dev, HMR
Typecheck:  npm run typecheck    # tsc --noEmit (all three processes)
Lint:       npm run lint         # eslint . ; --fix to autofix
Test:       npm test             # vitest run (unit: geometry, store)
Test watch: npm run test:watch
E2E:        npm run test:e2e     # playwright-electron smoke (launch, window-per-display)
Build:      npm run build        # electron-vite build
Package:    npm run package      # electron-builder → Windows installer
```

## Project Structure

```
src/
  main/                  → Electron main process
    index.ts             → app bootstrap
    display-manager.ts   → detect + fingerprint + watch displays
    window-manager.ts    → one BrowserWindow per display, pinning
    canvas-store.ts      → canvases, assignments, nodes, cameras (source of truth)
    pty-manager.ts       → node-pty lifecycle + data piping
    ipc.ts               → typed IPC handlers
  preload/
    index.ts             → contextBridge typed API
  renderer/
    main.tsx             → per-window app entry (reads displayId)
    canvas/              → infinite-canvas world container, pan/zoom, nodes
    terminal/            → xterm pane component, fit/resize
    hud/                 → per-monitor canvas picker (the launch/control plane)
    store.ts             → Zustand store synced over IPC
  shared/
    geometry.ts          → PURE world↔screen, grouping, bezel math (the crux)
    types.ts             → Display, Canvas, Node, Assignment, IPC message types
tests/
  unit/                  → vitest (geometry.test.ts is the priority suite)
  e2e/                   → playwright-electron
SPEC.md                  → this document (living)
```

## Code Style

Strict TS. `const` + arrow fns, `type` over `interface`, nullish/optional chaining, fail fast.
Geometry is pure and dependency-free so it can be exhaustively tested.

```ts
// shared/geometry.ts — pure, the part we unit-test hardest
export type Bounds = { x: number; y: number; width: number; height: number };
export type Camera = { panX: number; panY: number; zoom: number };

/** World offset for a monitor within its canvas group, anchor-relative + bezel-aware. */
export const monitorWorldOffset = (
  monitor: Bounds,
  anchor: Bounds,
  bezelPx: number,
): { x: number; y: number } => ({
  x: monitor.x - anchor.x + bezelGapBefore(monitor, anchor, bezelPx),
  y: monitor.y - anchor.y,
});

// main/pty-manager.ts — fail fast, never swallow
const spawnPty = (id: string, shell: string, cwd: string): IPty => {
  const pty = ptySpawn(shell, [], { name: 'xterm-color', cols: 80, rows: 24, cwd, env: process.env });
  pty.onData((data) => broadcastToCanvasWindows(id, { type: 'pty:data', id, data }));
  pty.onExit(({ exitCode }) => broadcastToCanvasWindows(id, { type: 'pty:exit', id, exitCode }));
  return pty;
};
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
- **E2E (Playwright + Electron):** smoke — app launches, creates exactly one window per mocked
  display, spawns a PTY pane, echoes input→output.
- **Manual multi-monitor:** true cross-display behavior (drag across a real bezel, hotplug) is
  verified by hand on Blake's 3-monitor setup; CI can't fake physical displays. Document the
  manual checklist.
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
   pane sends SIGWINCH and reflows (fit addon); copy/paste works; closing the pane kills the PTY.
4. **Spanning:** two monitors assigned to one canvas let a terminal be dragged continuously
   across the bezel seam (mosaic gap visible); assigning them to different canvases isolates them.
5. **Persistence:** monitor→canvas assignments survive an app restart via fingerprint.
6. **Sync:** pan/zoom on a canvas updates all its monitors together (target <16ms).

## Open Questions

1. **Product name** — keep "Mosaic" or something else?
2. **Persistence** — where/format for assignments + layout (JSON in `app.getPath('userData')`
   assumed). OK?
3. **Control plane shape** — is the canvas picker a always-present HUD overlay on each monitor
   (hotkey to summon), a dedicated control window, or both? The design reads like a per-monitor HUD.
4. **Default first-run assignment** — all monitors → one shared canvas (shows off spanning
   immediately, matches the 7,680×1440 design) vs. each monitor → its own canvas?
5. **Design launch screen** — wire the imported `Multi-Monitor.dc.html` in as the literal intro
   (needs the `claudeusercontent.com` bundle URL or the HTML), or rebuild that visual natively?
```
