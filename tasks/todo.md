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

- [x] **T2.1 — DisplayManager (main)**
  - Acceptance: enumerates all displays with `bounds`, `scaleFactor`, `rotation`, `label`; builds
    a **stable fingerprint** (label + resolution + position); watches `display-added` /
    `display-removed` / `display-metrics-changed` and emits a normalized DisplaySet; fingerprint
    function is pure + unit-tested.
  - Verify: unit test for fingerprint stability; launch logs every display; unplug/replug fires
    events on the 3-monitor rig.
  - Files: `src/main/display-manager.ts`, `src/shared/types.ts`, `tests/unit/fingerprint.test.ts`.

- [x] **T2.2 — WindowManager: one window per monitor (main) ★ Checkpoint B**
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

- [x] **T3.2 — CanvasStore + IPC sync + renderer mirror**
  - Acceptance: main holds the source-of-truth (canvases, monitor→canvas assignments, nodes at
    world coords, per-canvas camera) and broadcasts diffs; a Zustand store in each renderer
    subscribes to its canvas slice; reducer logic unit-tested.
  - Verify: store reducer unit tests green; a state change pushed from main updates the renderer.
  - Files: `src/main/canvas-store.ts`, `src/renderer/store.ts`, `src/main/ipc.ts`,
    `tests/unit/canvas-reducer.test.ts`.

- [x] **T3.3 — Infinite canvas + pan/zoom (renderer)**
  - Acceptance: a world container is transformed by `css = ((world − pan)·zoom − physicalOffset) /
    scaleFactor` (`worldContainerTransform`, `geometry.ts`); world units are PHYSICAL px and
    `physicalOffset` is subtracted AFTER zoom, never multiplied by it; terminal panes sit at world
    coords; pan (drag/middle-mouse) and zoom (wheel) update the canvas camera via main and stay in
    sync across all that canvas's windows. *(Transform/offset model evolved post-T3.3 across
    `da7c8db`, `bbfefcd`, `f0a926e` — see T3.7.)*
  - Verify: manual — pan/zoom moves content; on two windows of one canvas they track together
    (target <16ms).
  - Files: `src/renderer/canvas/CanvasView.tsx`, `src/renderer/canvas/useCamera.ts`,
    `src/renderer/store.ts`.

- [x] **T3.4 — Monitor→canvas assignment HUD (renderer)**
  - Acceptance: a per-monitor picker (the design's selector) reassigns a monitor's canvas live;
    WindowManager + renderers recompute group/anchor/offset and re-render immediately.
  - Verify: manual — reassign a monitor to another canvas; it switches without restart.
  - Files: `src/renderer/hud/CanvasPicker.tsx`, `src/main/window-manager.ts`,
    `src/renderer/store.ts`.

- [x] **T3.5 — Spanning + drag-across-bezel (integration)**
  - Acceptance: success criterion #4 — two monitors on one canvas render a node contiguously
    across the seam (**gapless by default**, `DEFAULT_BEZEL_PX = 0`; raise it to model a frame
    gap); a terminal can be dragged from one monitor onto the next; a node straddling the seam
    renders in both windows; PTY output is fanned out to all windows. Monitors on different
    canvases stay isolated. *(Cross-monitor drag uses a broadcast world-space hand-off because
    pointer events don't cross BrowserWindows — see T3.8.)*
  - Verify: manual on 3-monitor rig — drag a live terminal across the seam; split the monitors
    onto separate canvases and confirm isolation.
  - Files: `src/renderer/canvas/CanvasView.tsx`, `src/main/window-manager.ts`,
    `src/main/canvas-store.ts`.

- [x] **T3.6 — Persistence**
  - Acceptance: success criterion #5 — monitor→canvas assignments (keyed by fingerprint) and
    layout save to JSON in `app.getPath('userData')` and restore on launch.
  - Verify: assign monitors, restart the app, confirm assignments restored.
  - Files: `src/main/persistence.ts`, `src/main/canvas-store.ts`, `src/main/index.ts`.

- [x] **T3.7 — Mixed-DPI uniform-physical-size rendering** *(emerged post-Checkpoint C)*
  - Acceptance: world coordinates are PHYSICAL px; each window renders at `zoom/scaleFactor` and
    `offset/scaleFactor` so a continuous plane is the same physical size across mixed-DPI monitors;
    `physicalSpan` integrates per-monitor scale (a 125% monitor contributes its true physical
    width); offsets anchored over ALL displays are stable across reassignment (`e1c9400`); a
    perpendicular-axis tie-break handles stacked/2D (`1232a09`); the 8px `<body>` margin is reset.
  - Verify: `tests/e2e/dpi-alignment.spec.ts` via `MOSAIC_FAKE_DISPLAYS` asserts every world point
    collapses onto one continuous, uniform line across the 125% seam; geometry unit tests for the
    mixed-DPI + stacked cases. Commits `da7c8db`, `e1c9400`, `f0a926e`, `1232a09`, `86ef702`.
  - Files: `src/shared/geometry.ts`, `src/shared/canvas.ts`, `src/renderer/canvas/CanvasView.tsx`,
    `src/renderer/canvas/useCamera.ts`, `src/renderer/index.html`, `src/main/display-manager.ts`.

- [x] **T3.8 — Cross-window node-drag hand-off** *(emerged post-Checkpoint C)*
  - Acceptance: pointer events don't cross Electron BrowserWindows, so node drag broadcasts a
    monitor-independent world-space `DragState` (`scene.drag`, `grabDX/grabDY`); whichever window
    the cursor is over drives `moveNode` with its own `physicalOffset`; all five end-paths
    (pointerup, button-up off-window in the bezel gap, pointercancel, blur, unmount-while-driving)
    route through `setDrag(null)`, redundant ends dropped.
  - Verify: drag a terminal across all 3 monitors — stays under the cursor; geometry test asserts
    seam continuity. Commit `021abf6`; `CanvasView.tsx`, `canvas.ts`, `canvas-store.ts`.

> **CHECKPOINT C** — spanning + persistence; success criteria 1, 4, 5, 6 met. (Mixed-DPI + drag
> hardening, T3.7/T3.8, landed after C while validating on the real rig.)

---

## M4 — Launch screen / polish (independent tasks)

- [x] **T4.1 — Native chrome & shell polish**
  - Acceptance: a slim instrument header overlays each window — wordmark (→ setup), a LIVE monitor
    patch-strip + count readout (updates on hotplug), and the folded-in canvas picker — on a shared
    theme, reading as a polished native app. The frameless/pinned model gets a fixed bar (no
    draggable OS chrome, no per-window buttons); the bar fill is pointer-transparent so it never
    insets the canvas or blocks pan/spawn/drag (lessons #3, #13).
  - Verify: `typecheck`/`lint`/`unit`/`build` green; e2e (incl. a 125%-monitor drag-through-bar
    regression in `dpi-alignment.spec.ts`); per-monitor screenshots reviewed.
  - Files: `src/renderer/shell/TitleBar.tsx`, `src/renderer/shell/AppBar.tsx`,
    `src/renderer/styles/theme.ts`; `main.tsx` renders the bar; pure `canvasIds`/`monitorStrip`
    selectors in `shared/canvas.ts`; launch-screen hues unified; `hud/CanvasPicker.tsx` retired
    (folded into AppBar).

- [x] **T4.2 — Launch / control screen** *(native rebuild; first-run-only behind `ALWAYS_SHOW_LAUNCH`)*
  - Acceptance: a launch view shows detected monitors (floor-plan via `layoutMonitors`) and lets
    you assign canvases before entering, with an "Enter the workspace" transition. Shipped as a
    **native React rebuild** (not the imported HTML); first-run-only, the workspace wordmark
    reopens it; entering broadcasts `scene.entered` to every window. (`68ede97`, `9a16aca`.)
  - Verify: manual — launch shows the monitor map + assignment, transitions into the canvas.
  - Files: `src/renderer/launch/LaunchScreen.tsx`, `src/shared/launch.ts`, `src/main/index.ts`.

- [x] **T4.3 — Packaging (Windows installer)**
  - Acceptance: `npm run package` (`electron-vite build` + electron-builder) produces a per-user
    NSIS installer (`dist/Mosaic-<v>-setup.exe`, assisted, no admin elevation) **and** a portable
    `dist/Mosaic-<v>-portable.exe`. node-pty is `asarUnpack`ed so its native `.node` + ConPTY/winpty
    helpers load from `app.asar.unpacked/`; `npmRebuild: false` (the 1.1.0 N-API prebuild already
    loads under Electron — no C++ toolchain, lessons #8/#14); unsigned (dismissable SmartScreen
    warning). Brand-glyph icon generated dependency-free (`scripts/make-icon.mjs` → `build/icon.ico`).
  - Verify: ✅ `npm run package` emitted both artifacts; the PACKAGED node-pty spawns a real PTY;
    typecheck/lint/unit(92)/build green. ⧗ Manual (Blake): install + run on the 3-monitor rig
    confirms one pinned window per monitor.
  - Files: `electron-builder.yml`, `scripts/make-icon.mjs`, `build/icon.ico`,
    `package.json` (version → 0.1.0 + `icon` script). *(`dist/` is gitignored — artifacts not committed.)*

> **CHECKPOINT D — ✅ DONE:** T4.2 launch/control screen + T4.1 native chrome + T4.3 Windows
> installer (NSIS + portable) all built and verified. Manual install/run on the real rig is the
> last hands-on sign-off.

---

### Resolved decisions
The SPEC's original Open Questions are all resolved by shipped code: name = **Mosaic**; persistence
= fingerprint-keyed JSON `layout.json` in `userData` (T3.6); control plane = native launch/control
screen (T4.2) + the shell AppBar's folded-in per-monitor canvas picker (T4.1, superseding the
standalone T3.4 `CanvasPicker` HUD); first-run default = all monitors share
canvas `'main'` (`DEFAULT_CANVAS`); launch screen = native React rebuild, not the imported HTML.

### PTY-model reconciliation (M1 ↔ M3)
T1.3 acceptance said "closing the pane kills the PTY", but the M3 hardening (`f79c381`) deliberately
changed this: **spawn is idempotent and panes never kill the PTY on unmount** (`killAll` reaps on
quit), so reassigning a monitor doesn't end its live `claude` session. This supersedes T1.3 and
SPEC Success Criterion #3. ⚑ **Needs Blake's call** on the intended explicit-close/cleanup semantics.

### Open follow-ups (surfaced during the build)
- [ ] **Vertical-seam bezel** — `bezelGapBefore` applies the inset per VERTICAL seam (x-axis) only;
  stacked monitors get no horizontal-seam bezel (`f79c381` deferred it). ⚑ Decide if a y-axis bezel
  is wanted now that bezel default is 0.
- [ ] **Broader 2D mixed-DPI tests** — the audit added a vertical/2D `viewForDisplay` case, a
  mixed-DPI scaleFactor passthrough, and an irregular L-shape bezel test; still open: 3+ DPIs in
  L/T arrangements, diagonal-only adjacency, both-axis overlap.
- [ ] **Surface `ALWAYS_SHOW_LAUNCH` in the UI** instead of a source flag; polish the "you are here"
  marker / canvas color patches on the launch screen.
- [x] **Code-hygiene: retire the owner/mirror remnants** — done in the audit sweep (`0112a17`): the
  orphaned `pty:kill` channel/type/api/preload/`usePty.kill` chain removed end-to-end (kept
  `PtyManager.kill` for the pending explicit-close decision); the vestigial `ownerDisplayId` field
  removed type-wide; the stale "closing kills the PTY" / "owner window runs the live PTY" JSDoc
  corrected.
- [ ] **WindowManager.sync recreate-branch unit test** — `reconcileWindows` is unit-tested (pure), but
  `sync`'s recreate-when-window-lost branch + the closed-handler guard aren't. Needs a `BrowserWindow`
  factory injected into `WindowManager`; deferred (refactor of working, e2e-validated code, > the
  medium severity). (Audit `mosaic-code-audit`.)
- [ ] **Cross-window drag-handoff e2e** — the `scene.drag` broadcast (the riskiest IPC path) is covered
  by unit-level mapping + a single-window drag + geometry seam continuity, but no e2e proves a node
  driven under a second window's cursor across the seam. Needs a `scene.drag` diag seam (`__canvasState`
  exposes `scene.canvas` only). Deferred. (Audit `mosaic-code-audit`.)
- [x] **Diagnostic overlay removed** — the temporary per-window ruler/ticks/readout (`f0a926e`) was
  removed (`86ef702`) once mixed-DPI alignment was signed off; only the minimal read-only
  `window.__diag` seam is kept for the e2e.

---

## UI overhaul (PR #1, merged `1687de4`) — post-merge review follow-ups

From the independent pre-merge review (verdict: MERGE-WITH-FOLLOWUPS, **no blockers**; all six
`lessons.md` guardrails verified at the code level). None gate the baseline.

- [x] **Non-1-scaleFactor overlay guards for Minimap + AddMenu** — closed in `dpi-alignment.spec.ts`
  on the 125% **M** window. The **Minimap** (pointer-transparent container, like the AppBar) got a
  drag-through-empty-padding pan guard that fails if the overlay regresses to a solid slab/inset. The
  **AddMenu** has *no* transparent padding (single panel), so the drag-through framing didn't fit — it
  got the guard for *its* real DPI surface instead: a **frozen-spawn** test asserting a picked node
  lands at the DPI-correct `screenToWorldPoint` world point and **not** where a dropped `/scaleFactor`
  would put it (the off-identity proof `add-menu.spec.ts` can't make at sf 1). Both green in the full
  headed suite (56/56). (lessons #13)
- [ ] **PTY real-shell unit test flakes under full-suite load** — `tests/unit/pty-manager.test.ts`
  passes 2/2 in isolation (~3.8s) but its 10s internal `waitFor` can time out when the full suite runs
  (real shell + heavier import time), making the gate non-deterministic in constrained environments.
  Bump that test's timeout or isolate the real-PTY test. (Not a regression — pty files untouched by PR #1.)
- [ ] **Minimap viewport rect can go stale on bare window resize** — `Minimap.tsx` reads
  `window.innerWidth/Height` during render with no `resize` listener, so the "you-are-here" rect only
  refreshes on the next camera change. Add a `resize` listener (bump a counter) or accept the
  self-healing staleness. (nit)
- [ ] **Lock the camera-tween cancel ordering with a test** — `useCameraAnimation`'s commit nulls the
  handle before committing, so the post-commit re-render's `cancel()` is a no-op; correct but subtle. A
  one-line "a commit leaves nothing cancellable mid-frame" test pins it against future refactors. (nit)
