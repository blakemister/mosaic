# Mosaic — Task List

Dependency-ordered. Each task: **Acceptance** (true when done) · **Verify** (how to confirm) ·
**Files** (≤5 unless scaffold). Run `typecheck + lint + test` green before checking any task off.
See `tasks/plan.md` for the dependency graph, checkpoints, and parallelization.

---

## M0 — Scaffold (gates everything · sequential)

- [x] **T0.1 — Project scaffold & tooling**
  - Acceptance: electron-vite + strict TS + ESLint + Vitest installed; npm scripts `dev`,
    `build`, `typecheck`, `lint`, `test`, `package` exist; `typecheck`/`lint`/`test` pass on a
    sample suite.
  - Verify: `npm run typecheck && npm run lint && npm test` all green.
  - Files: `package.json`, `electron.vite.config.ts`, `tsconfig.json`, `.eslintrc.cjs`,
    `vitest.config.ts` (scaffold — generated, file-count exempt).

- [x] **T0.2 — Frameless window + secure IPC smoke**
  - Acceptance: main creates one frameless `BrowserWindow` (`contextIsolation: true`,
    `nodeIntegration: false`); preload exposes a typed `ping()`; renderer shows a "Mosaic"
    placeholder and completes one IPC round-trip; first real Vitest passes.
  - Verify: `npm run dev` opens a borderless window; renderer console shows `pong`.
  - Files: `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/main.tsx`,
    `src/renderer/index.html`, `src/shared/types.ts`.

---

## M1 — Interactive terminal, single window (★ proof · sequential)

- [x] **T1.1 — PTY IPC contract**
  - Acceptance: `shared/types.ts` defines PTY message types (`pty:spawn`, `pty:data`,
    `pty:input`, `pty:resize`, `pty:exit`) + channel names; imported by both main and renderer;
    compiles.
  - Verify: `npm run typecheck` green.
  - Files: `src/shared/types.ts`.

- [x] **T1.2 — PtyManager + IPC handlers (main)**
  - Acceptance: `node-pty` (ConPTY) spawns a shell; data is piped to the renderer; input and
    resize from renderer reach the PTY; pane close kills the process; errors propagate (no
    swallow). `node-pty` rebuilt against Electron's ABI.
  - Verify: temporary harness logs shell stdout in the renderer console; killing the window ends
    the child process (Task Manager / `tasklist`).
  - Files: `src/main/pty-manager.ts`, `src/main/ipc.ts`, `src/preload/index.ts`.

- [x] **T1.3 — xterm pane wired end-to-end (renderer) ★ Checkpoint A**
  - Acceptance: an xterm pane mounts; keystrokes route to the PTY and output renders live;
    running `claude` launches Claude Code with a working interactive prompt/slash menu, arrow-key
    history, and alt-screen TUIs (vim/htop); fit addon resize sends SIGWINCH and reflows;
    copy/paste works.
  - Verify: manual — launch app, type `claude`, drive the interactive UI, open `vim`, resize.
  - Files: `src/renderer/terminal/TerminalPane.tsx`, `src/renderer/terminal/usePty.ts`,
    `src/renderer/main.tsx`.

- [x] **T1.4 — Playwright-electron smoke (single window)**
  - Acceptance: an automated test launches the packaged app, spawns a pane, types a command, and
    asserts the echoed output appears.
  - Verify: `npm run test:e2e` green.
  - Files: `tests/e2e/terminal.spec.ts`, `playwright.config.ts`, `package.json` (script).

> **CHECKPOINT A** — interactive terminal proven. Confirm with Blake before starting M3.

---

## M2 — Multi-monitor pinning (parallelizable with M1 · sequential within)

- [ ] **T2.1 — DisplayManager (main)**
  - Acceptance: enumerates all displays with `bounds`, `scaleFactor`, `rotation`, `label`; builds
    a **stable fingerprint** (label + resolution + position); watches `display-added` /
    `display-removed` / `display-metrics-changed` and emits a normalized DisplaySet; fingerprint
    function is pure + unit-tested.
  - Verify: unit test for fingerprint stability; launch logs every display; unplug/replug fires
    events on the 3-monitor rig.
  - Files: `src/main/display-manager.ts`, `src/shared/types.ts`, `tests/unit/fingerprint.test.ts`.

- [ ] **T2.2 — WindowManager: one window per monitor (main) ★ Checkpoint B**
  - Acceptance: a frameless `BrowserWindow` is created per display, pinned to exactly fill its
    bounds; each renderer receives its `displayId`; hotplug creates/destroys the matching window
    without an app restart; each window can still spawn an interactive terminal (M1 reused).
  - Verify: manual on 3-monitor rig — one borderless window fills each monitor; unplug closes its
    window, replug reopens; spawn a terminal on each.
  - Files: `src/main/window-manager.ts`, `src/main/index.ts`, `src/renderer/main.tsx`.

> **CHECKPOINT B** — window-per-monitor pinned, terminals work on each.

---

## geometry — Pure engine (TDD · parallelizable with M1/M2)

- [x] **T3.1 — geometry.ts + exhaustive unit tests (TDD)**
  - Acceptance: pure, Electron-free functions for world↔screen transform, anchor selection,
    `monitorWorldOffset` (anchor-relative + bezel inset), and canvas grouping. Table-driven tests
    cover 1/2/3-monitor arrangements, mixed DPI, a monitor placed above, and live reassignment —
    satisfying success criterion #1.
  - Verify: `npm test` — geometry suite green; `geometry.ts` imports nothing from Electron.
  - Files: `src/shared/geometry.ts`, `tests/unit/geometry.test.ts`.

---

## M3 — Canvas engine (the meat · sequential, after T3.1)

- [ ] **T3.2 — CanvasStore + IPC sync + renderer mirror**
  - Acceptance: main holds the source-of-truth (canvases, monitor→canvas assignments, nodes at
    world coords, per-canvas camera) and broadcasts diffs; a Zustand store in each renderer
    subscribes to its canvas slice; reducer logic unit-tested.
  - Verify: store reducer unit tests green; a state change pushed from main updates the renderer.
  - Files: `src/main/canvas-store.ts`, `src/renderer/store.ts`, `src/main/ipc.ts`,
    `tests/unit/canvas-store.test.ts`.

- [ ] **T3.3 — Infinite canvas + pan/zoom (renderer)**
  - Acceptance: a world container is transformed by `camera × (1/scaleFactor) + physicalOffset`
    (from `geometry.ts`); terminal panes sit at world coords; pan (drag/space) and zoom (wheel)
    update the canvas camera via main and stay in sync across all that canvas's windows.
  - Verify: manual — pan/zoom moves content; on two windows of one canvas they track together
    (target <16ms).
  - Files: `src/renderer/canvas/CanvasView.tsx`, `src/renderer/canvas/useCamera.ts`,
    `src/renderer/store.ts`.

- [ ] **T3.4 — Monitor→canvas assignment HUD (renderer)**
  - Acceptance: a per-monitor picker (the design's selector) reassigns a monitor's canvas live;
    WindowManager + renderers recompute group/anchor/offset and re-render immediately.
  - Verify: manual — reassign a monitor to another canvas; it switches without restart.
  - Files: `src/renderer/hud/CanvasPicker.tsx`, `src/main/window-manager.ts`,
    `src/renderer/store.ts`.

- [ ] **T3.5 — Spanning + drag-across-bezel (integration)**
  - Acceptance: success criterion #4 — two monitors on one canvas render a node contiguously
    across the seam (mosaic bezel inset); a terminal can be dragged from one monitor onto the
    next; a node straddling the seam renders clipped in both windows; PTY output is broadcast to
    all the canvas's windows. Monitors on different canvases stay isolated.
  - Verify: manual on 3-monitor rig — drag a live terminal across the bezel; split the monitors
    onto separate canvases and confirm isolation.
  - Files: `src/renderer/canvas/CanvasView.tsx`, `src/main/window-manager.ts`,
    `src/main/canvas-store.ts`.

- [ ] **T3.6 — Persistence**
  - Acceptance: success criterion #5 — monitor→canvas assignments (keyed by fingerprint) and
    layout save to JSON in `app.getPath('userData')` and restore on launch.
  - Verify: assign monitors, restart the app, confirm assignments restored.
  - Files: `src/main/persistence.ts`, `src/main/canvas-store.ts`, `src/main/index.ts`.

> **CHECKPOINT C** — spanning + persistence; success criteria 1, 4, 5, 6 met.

---

## M4 — Launch screen / polish (independent tasks)

- [ ] **T4.1 — Native chrome & shell polish**
  - Acceptance: title bar / traffic-light styling, live monitor-count indicator, consistent
    theme — reads as a native app per the design.
  - Verify: visual review against the design.
  - Files: `src/renderer/shell/TitleBar.tsx`, `src/renderer/shell/AppBar.tsx`,
    `src/renderer/styles/*`.

- [ ] **T4.2 — Launch / control screen**
  - Acceptance: a launch view shows detected monitors and lets you assign canvases before
    entering, with an "Enter the workspace" transition — either wiring the imported
    `Multi-Monitor.dc.html` (needs the `claudeusercontent.com` bundle URL/HTML) or a native rebuild.
  - Verify: manual — launch shows the monitor map + assignment, transitions into the canvas.
  - Files: `src/renderer/launch/LaunchScreen.tsx`, `src/renderer/store.ts`.

- [ ] **T4.3 — Packaging (Windows installer)**
  - Acceptance: `npm run package` produces an installable Windows build that launches and pins a
    window per monitor.
  - Verify: install the artifact and run it on the 3-monitor rig.
  - Files: `electron-builder.yml`, `package.json` (build config).

> **CHECKPOINT D** — native-feeling launch/control screen; packaged installer.

---

### Open questions still pending (from SPEC.md §Open Questions)
Name (Mosaic?) · persistence location/format · control-plane shape (overlay vs window) ·
first-run default assignment · whether to wire the imported design HTML or rebuild natively.
None block M0–M3; they surface again at M4.
