# Implementation Plan: Mosaic — Multi-Monitor Infinite Canvas

Derived from `SPEC.md`. **Implemented through M4** — M3 (incl. post-Checkpoint-C hardening T3.7
mixed-DPI / T3.8 cross-window drag) + T4.1 native chrome + T4.2 launch screen + T4.3 Windows
installer (NSIS + portable). Living record — see `tasks/todo.md` for per-task status,
`tasks/lessons.md` for the gotchas log, and the git log for post-mortems.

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

**Checkpoint A (after M1) — ✅ DONE:** interactive-terminal proof; type `claude` into a pane and
use its TUI (`daa2fac`, `d6a3ba0`).
**Checkpoint B (after M2) — ✅ DONE:** one borderless window pinned per monitor; hotplug add/removes
it; each runs an interactive terminal (`47156b1`).
**Checkpoint C (after M3) — ✅ DONE:** spanning + persistence; success criteria 1, 4, 5, 6 met
(`55c1648`, `45b3f69`, `f79c381`). Mixed-DPI + cross-window drag hardened post-C (`f0a926e`, `021abf6`).
**Checkpoint D (after M4) — ✅ DONE:** launch/control screen (T4.2, `68ede97`/`9a16aca`) +
native chrome (T4.1) + Windows installer (T4.3, NSIS + portable) done.

**Workflow note:** M1, M2, and T3.1 touch disjoint files and can fan out in parallel in the
`/workflow`. M3 (after T3.1) and M4 are sequential. Recommended: do **M0 → M1 inline** to bank
the proof, then fan **M2 + T3.1** in parallel, then run M3, then M4.

## Risks & mitigations

| Risk | Outcome |
|---|---|
| `node-pty` native ABI mismatch with Electron | **RESOLVED — no break.** node-pty 1.1.0 N-API prebuilds are ABI-stable across Node (modules 137) and Electron 42 (modules 146); `electron-rebuild` was unnecessary. Verified by a real PTY round-trip + ConPTY tree-kill in T1.2 (`daa2fac`); the `AttachConsole failed` error is cosmetic. (lessons #8) |
| Mixed-DPI rendering (bounds are DIP; per-monitor scale) | **MATERIALIZED — the biggest late effort.** The "centralize px↔DIP" mitigation was wrong about the model. Fixed with a **physical-pixel world**: render `÷ scaleFactor`; `monitorWorldOffset` integrates each DIP segment by its covering monitor's scale (`physicalSpan`); a perpendicular tie-break handles stacked/2D; the 8px body margin was reset. Reproduced off-rig via `MOSAIC_FAKE_DISPLAYS` + `dpi-alignment.spec.ts`. (`da7c8db`, `e1c9400`, `f0a926e`, `1232a09`; lessons #2–5) |
| Same PTY rendered in two windows when a node straddles a seam | **RESOLVED.** `spawn` is idempotent (first window creates, others attach to broadcast output by id); panes do NOT kill the PTY on unmount, so reassigning a monitor doesn't end its shell (`killAll` reaps on quit). Owner/mirror split dropped (`f79c381`). Output broadcasts to all windows; only the focused xterm emits input. (lessons #7) |
| True multi-monitor behavior isn't CI-testable | **Mostly resolved.** Pure geometry unit tests (T3.1) PLUS `MOSAIC_FAKE_DISPLAYS` injection + `dpi-alignment.spec.ts` reproduce a 3-monitor mixed-DPI rig in CI; physical hotplug/drag still gets a manual pass. (lessons #12) |
| Many live terminals tax the canvas | xterm `webgl` addon; off-screen pane virtualization deferred to a later milestone. |
| Renderer security (terminals run arbitrary commands) | **Held from T0.2 (`40d4619`):** `contextIsolation` on, `nodeIntegration` off, sandbox on, typed/validated `contextBridge` IPC. |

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
