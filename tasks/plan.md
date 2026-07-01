---
type: reference
title: Mosaic — Implementation Plan
description: The Mosaic implementation plan — dependency graph, checkpoints, and the as-built coordinate model.
visibility: private
up: /tasks/_index.md
created: 2026-06-18
updated: 2026-07-01
---
# Implementation Plan: Mosaic — Multi-Monitor Infinite Canvas

Derived from `SPEC.md`. **Implemented through M4** — M3 (incl. post-Checkpoint-C hardening T3.7
mixed-DPI / T3.8 cross-window drag) + T4.1 native chrome + T4.2 launch screen + T4.3 Windows
installer (NSIS + portable). **M5 (v-next: owned nodes, Tier-1) IMPLEMENTED on `feat/vnext-tier1`**
(T5.1–T5.7, T5.9–T5.12; T5.8 gesture-passthrough deferred) — typed-node model + VERSION 2 persistence
migration + browser (native `WebContentsView` overlay) / file-browser (realpath-confined) / Monaco
editor nodes (HYBRID render; SPEC "v-next: Owned Nodes", rationale in `tasks/vnext-decision.md`); each
adversarially + in-app verified, cross-cutting gauntlet applied (lessons #17–#23), `/ship` = GO. Living
record — see `tasks/todo.md` for per-task status, `tasks/lessons.md` for the gotchas log, git for post-mortems.
**Post-M5 (UI-gap follow-ups, `feat/vnext-tier1`) — DONE:** node + canvas removal with resource teardown
(`595c067`), minimap click-to-recenter (`191a967`), editor Ctrl+S save-to-disk (`58ef709`), and browser
nav chrome — address bar / back-forward-reload / loading (`a65cef7`); tracked in `tasks/vnext-ui-gap-roadmap.md`.
Still open: browser gesture pass-through (T5.8), persisting a navigated url, node resize, header identity,
"open terminal here".

### Coordinate model (as built) — supersedes the geometry stubs below
World coordinates are **PHYSICAL px** (1 unit = 1px on a 100% monitor). Canonical render transform:
`css = ((world − pan)·zoom − physicalOffset) / scaleFactor` (`worldContainerTransform` +
`screenToWorldPoint` inverse, `geometry.ts`). Offsets integrate cumulative physical widths via
`physicalSpan`, anchored over **all** present displays (one global frame, `e1c9400`), with a
perpendicular-axis tie-break for stacked/2D layouts (`1232a09`). Cross-monitor node drag uses a
broadcast world-space `scene.drag` hand-off because pointer events don't cross `BrowserWindow`s
(`021abf6`). Default bezel is **0 / gapless** (`canvas.ts`, `86ef702`).

## Objective recap

Electron desktop app where **monitors are viewports** assigned to **canvases** (infinite planes).
v1 proof = a **fully interactive terminal** (real PTY, run `claude` in it) working **across
monitors**, where two monitors sharing a canvas form one continuous bezel-aware plane.

## Component dependency graph

```
                 ┌─────────────────────────┐
                 │ M0 Scaffold (tooling +   │  ← everything depends on this
                 │ frameless window + IPC)  │
                 └───────────┬──────────────┘
            ┌────────────────┼─────────────────────────────┐
            ▼                ▼                              ▼
  ┌───────────────────┐  ┌──────────────────┐   ┌──────────────────────┐
  │ M1 Interactive    │  │ M2 Multi-monitor │   │ geometry.ts (PURE)   │
  │ terminal (1 win)  │  │ pinning          │   │ T3.1 — buildable any │
  │ PtyMgr→IPC→xterm  │  │ DisplayMgr +     │   │ time after M0,       │
  │  ★ proof gate     │  │ WindowMgr        │   │ TDD, no Electron     │
  └─────────┬─────────┘  └────────┬─────────┘   └──────────┬───────────┘
            │  (renderer reused)   │                        │
            └──────────┬───────────┘                        │
                       ▼                                     │
            ┌──────────────────────────────────────────────▼─────────┐
            │ M3 Canvas engine                                         │
            │ CanvasStore+sync → pan/zoom → assignment HUD →           │
            │ spanning/drag-across-bezel → persistence                 │
            └───────────────────────────┬─────────────────────────────┘
                                        ▼
                              ┌────────────────────┐
                              │ M4 Launch screen / │
                              │ polish / packaging │
                              └────────────────────┘
```

**Shared contract** (`shared/types.ts`) is consumed by main, preload, and renderer — defined
incrementally as each slice needs it (PTY messages in M1, Display/Canvas/Assignment in M2/M3).

## Why these slices are vertical

Each task cuts through the whole stack to a runnable increment rather than building a horizontal
layer. T1.3 isn't "the renderer layer" — it's "type into a pane and `claude` responds,"
exercising main→preload→renderer end-to-end. T3.5 isn't "the spanning module" — it's "drag a
terminal across a real bezel." Every task leaves the app launchable.

## Phase order, checkpoints, and parallelism

| Phase | Tasks | Sequential within? | Can parallelize with |
|---|---|---|---|
| **M0** Scaffold | T0.1 → T0.2 | yes | — (gates everything) |
| **M1** Interactive terminal | T1.1 → T1.2 → T1.3 → T1.4 | yes | M2, T3.1 |
| **M2** Multi-monitor pinning | T2.1 → T2.2 | yes | M1, T3.1 |
| **geom** Pure geometry | T3.1 (TDD) | — | M1, M2 (no shared files) |
| **M3** Canvas engine | T3.2 → T3.3 → T3.4 → T3.5 → T3.6 | yes (T3.1 first) | — |
| **M4** Polish | T4.1 / T4.2 / T4.3 | independent | each other |
| **M5.1** Typed-node model + persistence | T5.1 → T5.2, T5.3 | T5.3 ∥ T5.2 | — (foundation) |
| **M5.2** Node-render substrate | T5.4, T5.5 → T5.6 | T5.4 ∥ T5.5 | — |
| **M5.3** Browser node | T5.7 → T5.8 | yes | **M5.4, M5.5** (disjoint files) |
| **M5.4** File-browser node | T5.9 | — | **M5.3, M5.5** |
| **M5.5** Editor node (Monaco) | T5.10 | — | **M5.3, M5.4** |
| **M5.6** Multi-node + DPI regression | T5.11 → T5.12 | yes | — (joins all kinds) |

**Checkpoint A (after M1) — ✅ DONE:** interactive-terminal proof; type `claude` into a pane and
use its TUI (`daa2fac`, `d6a3ba0`).
**Checkpoint B (after M2) — ✅ DONE:** one borderless window pinned per monitor; hotplug add/removes
it; each runs an interactive terminal (`47156b1`).
**Checkpoint C (after M3) — ✅ DONE:** spanning + persistence; success criteria 1, 4, 5, 6 met
(`55c1648`, `45b3f69`, `f79c381`). Mixed-DPI + cross-window drag hardened post-C (`f0a926e`, `021abf6`).
**Checkpoint D (after M4) — ✅ DONE:** launch/control screen (T4.2, `68ede97`/`9a16aca`) +
native chrome (T4.1) + Windows installer (T4.3, NSIS + portable) done.
**Checkpoint E (after M5) — v-next owned nodes:** typed-node model + three owned interactive nodes
(browser / files / editor); success criteria 7–11 met; the DPI-alignment invariant holds for **every**
kind across the 125% seam at `zoom ∈ {0.5,1,2}`, `offset ≠ 0`; `/ship` returns *go* on `feat/vnext-tier1`.

**Workflow note:** M1, M2, and T3.1 touch disjoint files and can fan out in parallel in the
`/workflow`. M3 (after T3.1) and M4 are sequential. Recommended: do **M0 → M1 inline** to bank
the proof, then fan **M2 + T3.1** in parallel, then run M3, then M4.

**v-next (M5) workflow note:** M5.1 → M5.2 are sequential foundations (the typed model + the render
substrate gate everything). After M5.2, the three node kinds **M5.3 (browser) / M5.4 (files) / M5.5
(editor)** touch disjoint files (`browser/` vs `files/` vs `editor/` panes + their own main managers)
and **fan out in worktree-isolated parallel**; M5.6 joins them for the multi-node + mixed-DPI/spanning
regression. The browser node is the only cross-cutting one (it touches `CanvasView`'s overlay push and
`node-overlay.ts`), so its overlay-push edits land in M5.2/M5.3 **serially in the main loop** (doctrine
#7), not in a fan-out.

## Risks & mitigations

| Risk | Outcome |
|---|---|
| `node-pty` native ABI mismatch with Electron | **RESOLVED — no break.** node-pty 1.1.0 N-API prebuilds are ABI-stable across Node (modules 137) and Electron 42 (modules 146); `electron-rebuild` was unnecessary. Verified by a real PTY round-trip + ConPTY tree-kill in T1.2 (`daa2fac`); the `AttachConsole failed` error is cosmetic. (lessons #8) |
| Mixed-DPI rendering (bounds are DIP; per-monitor scale) | **MATERIALIZED — the biggest late effort.** The "centralize px↔DIP" mitigation was wrong about the model. Fixed with a **physical-pixel world**: render `÷ scaleFactor`; `monitorWorldOffset` integrates each DIP segment by its covering monitor's scale (`physicalSpan`); a perpendicular tie-break handles stacked/2D; the 8px body margin was reset. Reproduced off-rig via `MOSAIC_FAKE_DISPLAYS` + `dpi-alignment.spec.ts`. (`da7c8db`, `e1c9400`, `f0a926e`, `1232a09`; lessons #2–5) |
| Same PTY rendered in two windows when a node straddles a seam | **RESOLVED.** `spawn` is idempotent (first window creates, others attach to broadcast output by id); panes do NOT kill the PTY on unmount, so reassigning a monitor doesn't end its shell (`killAll` reaps on quit). Owner/mirror split dropped (`f79c381`). Output broadcasts to all windows; only the focused xterm emits input. (lessons #7) |
| True multi-monitor behavior isn't CI-testable | **Mostly resolved.** Pure geometry unit tests (T3.1) PLUS `MOSAIC_FAKE_DISPLAYS` injection + `dpi-alignment.spec.ts` reproduce a 3-monitor mixed-DPI rig in CI; physical hotplug/drag still gets a manual pass. (lessons #12) |
| Many live terminals tax the canvas | xterm `webgl` addon; off-screen pane virtualization deferred to a later milestone. |
| Renderer security (terminals run arbitrary commands) | **Held from T0.2 (`40d4619`):** `contextIsolation` on, `nodeIntegration` off, sandbox on, typed/validated `contextBridge` IPC. |
| **v-next:** native browser overlay drifts/lags the DOM (positioned in main, not the CSS transform) | **Mitigated by design (M5.2):** renderer is the SOLE evaluator (`overlayBounds` applies the one canonical transform), main is a dumb applier; bounds pushed from BOTH camera-write sites via one `pushOverlayBounds`; spike confirmed `setBounds`-from-transform lands exactly on prediction incl. negative-x seam; off-identity test catches a dropped `/scaleFactor` (>50px) and a fixed-DIP header. |
| **v-next:** browser gesture pass-through over the opaque, pointer-opaque, z-above native view (#1 risk) | **Open — T5.8.** A `pointerdown` over the view never reaches the renderer, so a thin always-on-top transparent capture layer is likely mandatory (vs detach/hide-on-gesture); enumerate ALL end-paths idempotently (doctrine #6); decide on Blake's rig. If neither candidate is acceptable → fast-track compositor (b) for the browser kind only. |
| **v-next:** Monaco hit-testing wrong under an ancestor CSS `scale()` at `zoom≠1` | **Mitigated (M5.5):** reconcile Monaco `layout()` with the canonical zoom (intra-node, not a 2nd transform); click-accuracy test at `zoom ∈ {0.5,2}`, `offset≠0`. |
| **v-next:** guest web view loads arbitrary sites; new IPC payloads unvalidated | **Mitigated (M5.1/M5.2):** guest `webPreferences` (no `mosaic` preload, `sandbox` on), `setWindowOpenHandler` deny + `will-navigate` http(s)-confined; zero-dep `ipc-guards.ts` validates every payload (`assertHttpUrl`/`assertConfinedPath`), pure-unit-tested. |
| **v-next:** persistence `VERSION 1→2` wipes every existing user's assignments + cameras | **Mitigated (M5.1):** `loadLayout` becomes a per-version ladder that ACCEPTS a v1 file (never `return null`), coercing missing `kind→'terminal'`; guarded by an absolute-output v1-fixture migration test. |
| **v-next:** seam-straddling `WebContentsView` clip behavior assumed, not proven | **v1 ships majority-window** (placeholder skeleton in the other window); spike confirmed negative-x clips without error; full dual-window live straddle is a logged follow-up. |

## Verification discipline

- `npm run typecheck && npm run lint && npm test` green before every commit.
- `geometry.ts` stays pure (no Electron imports) so its suite is the fast correctness backbone.
- Each task's `Verify` step in `tasks/todo.md` is run before the task is checked off.
- Cross-display behavior gets a hands-on pass on Blake's 3-monitor rig at checkpoints — but
  cross-DPI alignment is now ALSO reproduced in automation: `MOSAIC_FAKE_DISPLAYS` injects a
  synthetic 3-monitor mixed-DPI layout and `tests/e2e/dpi-alignment.spec.ts` asserts every world
  point collapses onto one continuous line across the 125% seam.
- Run an **adversarial review** on every non-trivial subsystem before "done" — it caught real bugs
  in the bezel, the cross-window drag, and the PTY model (lessons #12). Keep `tasks/lessons.md`
  current as the gotchas log.
