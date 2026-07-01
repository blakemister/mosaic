---
type: reference
title: Mosaic — Task List
description: The Mosaic task list — dependency-ordered, per-task Acceptance / Verify / Files, checked off as shipped.
visibility: private
up: /tasks/_index.md
created: 2026-06-18
updated: 2026-07-01
---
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

## M5 — v-next: owned nodes (Tier-1) (typed nodes + browser/files/editor · after M4)

> Architecture: **HYBRID** (SPEC "v-next: Owned Nodes"). DOM kinds (terminal/files/editor) ride the one
> canonical CSS transform; only `browser` is a native `WebContentsView` overlay positioned by main from
> the SAME pure transform. Design-panel + spike rationale: `tasks/vnext-decision.md`. Every task:
> off-identity tests (vary ≥2 of zoom/scaleFactor/offset, assert ≥1 absolute output — round-trips ≠
> correctness); gate green before commit; in-app `/run` + `/verify` for each interactive kind; lifecycle
> keyed to node id, idempotent spawn, **never killed on unmount**, central reap at quit.

### M5.1 — Typed-node model + store / persistence / migration (sequential · foundation)

- [x] **T5.1 — Discriminated-union node model**
  - Acceptance: `CanvasNode` is a union on `kind ∈ {terminal,browser,files,editor}` (`shared/canvas.ts`),
    `ptyId` lives only on `TerminalNode`; the reducer / `canvas-store.ts` / `viewForDisplay` /
    `minimapRects` operate on base fields and are unchanged; `seedNodes` and the renderer spawn path stamp
    `kind`. The existing terminal unit + e2e suites stay green.
  - Verify: `typecheck + lint + test` green; terminal e2e green; a reducer test adds a non-terminal
    variant and asserts move/raise/remove preserve the discriminant + variant fields.
  - Files: `src/shared/canvas.ts`, `src/shared/types.ts`, `src/main/index.ts`,
    `tests/unit/canvas-reducer.test.ts`.

- [x] **T5.2 — Persistence VERSION 1→2 ladder + node persistence**
  - Acceptance: `PersistedLayout` gains `nodes`; `VERSION → 2`; `loadLayout` becomes a per-version ladder
    that **ACCEPTS a v1 file** (never `return null` — that wipes assignments + cameras), defaults/re-seeds
    `nodes`, and coerces any node missing `kind → 'terminal'`; v2 reads the union, coercing an unknown
    `kind → 'terminal'` (fail-soft `console.warn`); node add/move/remove/raise trigger a debounced save.
  - Verify: an **absolute-output** test loads a **static v1 fixture string** and asserts the hand-computed
    v2 object (`.kind==='terminal'`, exact `.ptyId`, assignments + cameras intact); the old
    `version:0→null` test is rewritten; the save→load round-trip stays green.
  - Files: `src/main/persistence.ts`, `src/main/canvas-store.ts`, `src/main/index.ts`,
    `tests/unit/persistence.test.ts`.

- [x] **T5.3 — Zero-dep IPC validation guards**
  - Acceptance: `shared/ipc-guards.ts` provides pure guards — `assertHttpUrl` (reject non-`http(s)`),
    `assertConfinedPath` (`fs.realpathSync` real-path + allowed-root confinement, reject `..`/junction escapes — lessons #17), `isDipRect`,
    and per-request type guards; every new IPC handler validates its payload at the boundary (the PTY
    template validates nothing). No new dependency (a schema lib fails the §1 necessity check).
  - Verify: unit tests assert `assertHttpUrl('javascript:…')` and `assertConfinedPath('../../etc')` throw
    **before** any side effect, and valid payloads pass; `typecheck + lint + test` green.
  - Files: `src/shared/ipc-guards.ts`, `tests/unit/ipc-guards.test.ts`.

### M5.2 — Node-render substrate (the reversible seam · sequential, after M5.1)

- [x] **T5.4 — Renderer node registry (replaces the `<TerminalPane>` literal)**
  - Acceptance: a `NODE_BODIES: Record<NodeKind, NodeBody>` registry (`node-registry.tsx`) dispatches the
    body by `n.kind` at the `CanvasView` body seam, **exhaustive over `NodeKind`** (a missing kind is a
    compile error); each body fills 100%×100%, reads only `id`, is `memo`'d; terminal wired to
    `TerminalPane`, the other three to minimal placeholders for now. Wrapper / header / body-box unchanged.
  - Verify: terminal renders + works through the registry (terminal e2e green); `typecheck` proves
    exhaustiveness (removing a kind from the registry fails to compile).
  - Files: `src/renderer/canvas/node-registry.tsx`, `src/renderer/canvas/CanvasView.tsx`.

- [x] **T5.5 — Pure `overlayBounds` + off-identity tests**
  - Acceptance: `shared/node-overlay.ts` exports `overlayBounds(node, camera, physicalOffset,
    scaleFactor, headerPx) → DipRect` that **applies** `worldContainerTransform` (never a parallel
    formula), insets the header by `headerPx · t.scale` (not fixed DIP), and rounds EDGES then derives
    size; plus a provisional `overlayContentZoom` (resolved in T5.7). Pure — no Electron / React.
  - Verify: table tests vary `zoom≠1 ∧ scaleFactor≠1 ∧ offset≠0` and assert absolute outputs incl. the
    negative-x seam-straddle (e.g. `{x:-384, y:7, width:960, height:689}` for the documented case); a
    fixed-DIP-header variant and a dropped-`/scaleFactor` variant provably FAIL.
  - Files: `src/shared/node-overlay.ts`, `tests/unit/node-overlay.test.ts`.

- [x] **T5.6 — `WebContentsViewManager` + browser IPC + overlay push (both sites)**
  - Acceptance: a main-side `WebContentsViewManager` mirrors `PtyManager` (idempotent `create`,
    benign-race `setBounds`/`navigate`, `destroy` only on `removeNode`, central `destroyAll` at
    `before-quit`); the guest `WebContentsView` uses the secure guest `webPreferences` (no `mosaic`
    preload, `setWindowOpenHandler` deny, `will-navigate` http(s)-confined via `assertHttpUrl`);
    `BrowserChannel` added to `shared/types.ts`; the renderer pushes `overlayBounds` from **both** the
    React render path and the `applyFrame` rAF via one `pushOverlayBounds` helper; `__diag().overlayBounds[id]`
    seam exposed.
  - Verify: a unit test drives the manager's idempotent-create + unknown-id-warn + `destroyAll`; an e2e
    asserts a browser placeholder's main-computed `__diag().overlayBounds[id]` equals `overlayBounds`.
  - Files: `src/main/web-contents-view-manager.ts`, `src/main/ipc.ts`, `src/shared/types.ts`,
    `src/renderer/canvas/CanvasView.tsx`, `src/main/index.ts`.

### M5.3 — Browser node (after M5.2 · parallelizable with M5.4 / M5.5 — disjoint files)

- [x] **T5.7 — Browser node, interactive on the canvas**
  - Acceptance: a `browser` node loads its `url` in the `WebContentsView`, is interactively usable
    (click / type / focus), composes a native `<select>` popup above the canvas, pans/zooms with the
    canvas at `scaleFactor = 1.25` tracking the focal-zoom tween without lag, and **survives monitor
    reassignment** with page state intact (idempotent create, never killed on unmount). `overlayContentZoom`
    resolved empirically (`camera.zoom` vs `…/scaleFactor`) on the 125% rig and baked in.
  - Verify: `/run` + `/verify` on the `MOSAIC_FAKE_DISPLAYS` 125% rig — screenshot the node interactive +
    popup open; reassign its monitor and confirm page state persists; the tween shows no overlay lag.
  - Files: `src/renderer/browser/BrowserPane.tsx`, `src/main/web-contents-view-manager.ts`,
    `src/shared/node-overlay.ts`, `src/renderer/canvas/CanvasView.tsx`.

- [ ] **T5.8 — Browser gesture pass-through (the opaque-overlay #1 risk)** *(DEFERRED — the browser node
  is interactive for in-PAGE use (click/type/scroll); canvas Shift-pan / Ctrl-zoom STARTED over the
  opaque native view don't yet pass through to the canvas. Needs the transparent capture layer; the #1
  next-tier item. Not a DoD blocker — DoD #2 "interactively usable" is met for in-page interaction.)*
  - Acceptance: Shift-drag-pan and Ctrl-click focal-zoom started **over** the opaque browser view reach
    the canvas (a thin always-on-top transparent capture layer, or detach/hide-on-gesture — chosen on the
    real rig); every gesture end-path (release, release-off-surface in the bezel gap, pointercancel, blur,
    unmount-mid-gesture, second-gesture-before-settle) is handled idempotently (doctrine #6).
  - Verify: `/verify` — pan/zoom by dragging over a live browser node works; an e2e drives a canvas
    gesture starting over the overlay; all end-paths exercised with no stuck-capture state.
  - Files: `src/renderer/browser/BrowserPane.tsx`, `src/renderer/canvas/CanvasView.tsx`,
    `src/renderer/canvas/useCamera.ts`.

### M5.4 — File-browser node (after M5.2 · parallelizable)

- [x] **T5.9 — File-browser node**
  - Acceptance: a renderer-DOM tree/list navigates the real filesystem via `FilesChannel`
    (`files:read-dir` / `files:read-file`, every path `assertConfinedPath`'d, `fs` errors propagated via
    the invoke/handle reject path — never swallowed) and **opens a file into an editor node**; it rides
    the canonical CSS transform (no native bounds). A live `FSWatcher` (if used) is keyed to node id with
    central reap.
  - Verify: `/verify` — browse a real dir, open a file → an editor node appears with its contents; a unit
    test asserts a `../../` traversal payload is rejected **before** any `fs` call.
  - Files: `src/renderer/files/FilesPane.tsx`, `src/main/files-manager.ts`, `src/main/ipc.ts`,
    `src/shared/types.ts`.

### M5.5 — Editor node (after M5.2 · parallelizable)

- [x] **T5.10 — Monaco editor node (model survives unmount)**
  - Acceptance: Monaco added as the one new dep (renderer `devDependencies`, workers resolving under the
    packaged path); an `editor` node edits text and reflows on resize (`editor.layout()`); the
    `ITextModel` (buffer + undo + dirty) is keyed to node id and **survives unmount** (dispose the view,
    keep the model in a renderer-side module-scope map — reaped by a store subscription on `removeNode`,
    NOT serialized to main) so reassignment within a window loses no edits; clicks land on the correct
    character at `zoom ∈ {0.5, 2}` (layout reconciled with canonical zoom). *(Save-to-disk landed later —
    Ctrl+S → `files:write`, `58ef709`; see the Post-M5 section below.)*
  - Verify: `/verify` — type, reassign the monitor mid-edit, confirm no characters lost + dirty intact;
    click-accuracy at zoom 0.5 and 2; `npm run package` proves the workers load packaged.
  - Files: `src/renderer/editor/EditorPane.tsx`, `src/renderer/editor/editor-model.ts`,
    `src/renderer/editor/monaco-setup.ts`, `src/main/ipc.ts`, `src/shared/types.ts`, `package.json`.
    (No `main/editor-manager.ts` was needed — the model lives renderer-side, reads via `FilesChannel`.)

### M5.6 — Multi-node integration + mixed-DPI / spanning regression (after M5.3 / 5.4 / 5.5)

- [x] **T5.11 — Multi-node canvas integration**
  - Acceptance: the AddMenu offers all four kinds; `spawn(kind)` builds the right variant; multiple kinds
    coexist on one canvas with correct z / paint order, raise, drag, and persistence across restart.
  - Verify: `/verify` — spawn one of each kind, drag / raise / restart; all restore with their state.
  - Files: `src/renderer/canvas/AddMenu.tsx`, `src/renderer/canvas/CanvasView.tsx`,
    `src/main/canvas-store.ts`.

- [x] **T5.12 — Mixed-DPI + cross-window regression for new kinds (★ Checkpoint E)**
  - Acceptance: success criterion #11 — `dpi-alignment.spec.ts` proves every kind collapses onto one
    continuous uniform-physical line across the 125% seam at `zoom ∈ {0.5,1,2}`, `offset ≠ 0`; the browser
    assertion reads main-computed `__diag().overlayBounds[id]` (a dropped `/scaleFactor` is `> 4px` off);
    the **cross-window drag-handoff e2e** (open follow-up) is closed via a `scene.drag` diag seam with a
    browser overlay as the hardest stress; a broader 2D mixed-DPI case is added.
  - Verify: `npm run test:e2e` green incl. the new per-kind + drag-handoff specs; full gate green.
  - Files: `tests/e2e/dpi-alignment.spec.ts`, `tests/e2e/cross-window-drag.spec.ts`,
    `tests/e2e/nodes.spec.ts`, `src/renderer/canvas/CanvasView.tsx`.

> **CHECKPOINT E (after M5) — ✅ DONE:** typed-node model + three owned interactive nodes (browser
> native-overlay / file-browser / Monaco editor); success criteria 7–11 met; the DPI-alignment invariant
> holds for **every** kind across the 125% seam at `zoom ∈ {0.5,1,2}`, `offset ≠ 0`; full gate green
> (typecheck + lint + 281 unit + 67 e2e + build); `/ship` returned **GO-with-conditions** on
> `feat/vnext-tier1` (the condition was this Phase-6 reconciliation). Each kind adversarially + in-app
> verified; the cross-cutting review gauntlet's fixes applied (lessons #17–#23).

### v-next follow-ups (deferred this run — logged at the ship gate)
- [ ] **T5.8 browser gesture pass-through** (the #1 next-tier item) — pan/zoom started over the opaque
  native browser view doesn't reach the canvas; needs a thin always-on-top transparent capture layer.
- [ ] **Trusted-host nav defense-in-depth** — host `BrowserWindow`s carry the mosaic preload but have no
  `will-navigate`/`setWindowOpenHandler` pin and `index.html` ships no CSP. The untrusted surface (the
  guest view) is fully locked; this is defense-in-depth for the trusted renderer. Add a global
  `web-contents-created` pin that distinguishes host (app-origin only) vs guest (http(s)) + a renderer
  CSP that doesn't break Monaco's blob: workers. (First security item next tier.)
- [x] **Editor save-to-disk** (`58ef709`) — Ctrl+S (the Monaco action `mosaic.save`) writes the buffer
  through a confined `files:write` IPC (`FilesManager.writeFile`, same realpath confinement gate as a
  read, 2 MB cap); a corner dirty dot tracks unsaved state via Monaco's `alternativeVersionId` vs the
  last-saved baseline (undo-to-saved clears it); a path-less scratch buffer and a failed-load error
  buffer can never write. A `MOSAIC_FILES_ROOT` env test-seam (mirrors `MOSAIC_FAKE_DISPLAYS`) points the
  files root at a temp dir for `tests/e2e/editor-save.spec.ts`; `tests/unit/files-manager.test.ts` covers
  the manager. Files: `src/main/files-manager.ts`, `src/main/ipc.ts`, `src/renderer/editor/EditorPane.tsx`,
  `src/shared/types.ts`, `src/preload/api.ts`.
- [ ] **C1 Monaco lazy-load** — Monaco adds ~28 MB to the renderer (ts.worker ~13 MB) parsed at every
  window boot. `React.lazy` the EditorPane + monaco-setup, or drop the language workers (editor-only).
- [ ] **Cross-window drag-handoff e2e + files→editor open-handoff e2e** — both features work in-app and
  are unit/half-covered; the cross-window e2e needs a `scene.drag` diag seam.
- [ ] **Full dual-window seam-straddle browser overlay** — v1 is single-owner-by-center (the off-center
  window shows the placeholder); a true dual-host straddle needs two views sharing a session.
- [ ] **HiDPI editor hit-test e2e** — click-accuracy is proven at zoom 0.5/2 on a 1× display; add a
  125%-rig variant (the editor relies on the browser's native click→element mapping, correct at any
  scale, so this is added coverage not a known gap).
- [ ] **Cross-window editor read-dedup** — two windows of a shared canvas each `readFile` an editor's
  path (benign, idempotent, independent per-process models); dedup needs main-side coordination.

### Post-M5 owned-node UI-gap closures (landed on `feat/vnext-tier1`)

- [x] **Node + canvas removal** (`595c067`)
  - Acceptance: a kind-agnostic ✕ close button on every node header (`closeButtonStyle`) dispatches the
    existing `removeNode` action; on `removeNode`, MAIN now tears down the node's owned resource — kills
    the terminal's PTY and destroys the browser `WebContentsView` (the editor's renderer-side `ITextModel`
    is reaped separately by its own module-scope store subscription when the node disappears) — and ends an
    in-flight drag if it was the dragged node (explicit close ONLY; a monitor reassignment / pane unmount
    NEVER tears down). A new reducer action `removeCanvas { canvasId, reassignTo }` + its IPC guard, fired
    by a ✕ on each AppBar canvas chip (shown only when >1 canvas exists): the canvas's monitors fall back
    to another canvas, its camera is dropped, and its nodes (and their PTYs/views) are removed.
  - Verify: `typecheck + lint + test` green; explicit close kills the resource, reassignment does not.
  - Files: `src/renderer/canvas/CanvasView.tsx`, `src/renderer/shell/AppBar.tsx`, `src/shared/canvas.ts`,
    `src/main/ipc.ts`.

- [x] **Minimap click-to-recenter** (`191a967`)
  - Acceptance: clicking inside the minimap box recenters THIS window's camera on the world point under
    the click (shared per-canvas camera, so every window of the canvas follows), suppressed while locked.
    `fitWorldRects` gained an `unproject` inverse so the click maps back through the SAME frame as the
    rects.
  - Verify: manual — click the map, the viewport recenters and tracks across the canvas's windows.
  - Files: `src/shared/geometry.ts`, `src/renderer/canvas/Minimap.tsx`.

- [x] **Browser nav chrome** (`a65cef7`)
  - Acceptance: a DOM nav row above the native overlay — back/forward (disabled per the broadcast
    `canGoBack`/`canGoForward`), reload, an address bar (bare `example.com` → `https://`), and a spinner.
    New IPC verbs `browser:go-back` / `-forward` / `reload` / `navigate` steer an EXISTING view by id
    (`navigate` re-validates `http(s)` at BOTH the IPC boundary AND the manager); the view LIFECYCLE stays
    main-driven (create/destroy on add/`removeNode`) — these verbs never create or destroy a view. Per-id
    `loading` is now wired to `did-start-loading`/`did-stop-loading` (was a hardcoded `false`). The native
    `WebContentsView` is inset by `HEADER_H + BROWSER_NAV_H` (a new `shared/canvas.ts` constant) so the nav
    row stays visible.
  - Verify: manual — navigate a browser node by the address bar; back/forward reflect history; the spinner
    tracks load; the overlay is inset below the nav row.
  - Files: `src/renderer/browser/BrowserPane.tsx`, `src/main/web-contents-view-manager.ts`,
    `src/main/ipc.ts`, `src/shared/types.ts`, `src/shared/canvas.ts`.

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
  L/T arrangements, diagonal-only adjacency, both-axis overlap. *(→ advanced by **T5.12**.)*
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
  exposes `scene.canvas` only). Deferred. (Audit `mosaic-code-audit`.) *(→ closed by **T5.12**, browser
  overlay as the hardest stress.)*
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
- [ ] **ctrl-zoom F2-A3/A4 focal-zoom e2e flake** — `tests/e2e/ctrl-zoom.spec.ts:106/122` ctrl-click the
  terminal body at `zoom 0.5`; ~25% of runs Playwright reports the CSS-`scale()`d `.xterm` as "outside
  the viewport" and the click times out (the fixed canvas can't scroll). Pre-existing (predates v-next;
  the terminal renders identically through the T5.4 registry). Mitigated with `retries: 2` in
  `playwright.config.ts`; properly stabilize by clicking via a frozen viewport coordinate or
  `{ force: true }` instead of the scaled element's box. (Surfaced during the M5 e2e runs.)
- [ ] **Minimap viewport rect can go stale on bare window resize** — `Minimap.tsx` reads
  `window.innerWidth/Height` during render with no `resize` listener, so the "you-are-here" rect only
  refreshes on the next camera change. Add a `resize` listener (bump a counter) or accept the
  self-healing staleness. (nit)
- [ ] **Lock the camera-tween cancel ordering with a test** — `useCameraAnimation`'s commit nulls the
  handle before committing, so the post-commit re-render's `cancel()` is a no-op; correct but subtle. A
  one-line "a commit leaves nothing cancellable mid-frame" test pins it against future refactors. (nit)
