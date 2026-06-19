# Implementation Plan: Mosaic — Multi-Monitor Infinite Canvas

Derived from `SPEC.md` (locked). Phase 2–3 artifact (Plan + Tasks). Read-only — no code yet.
Task checklist lives in `tasks/todo.md`.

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

**Checkpoint A (after M1):** ★ interactive-terminal proof — you can type `claude` into a pane and
use its TUI. *This is the "did we do it right" gate; stop and confirm before M3.*
**Checkpoint B (after M2):** one borderless window pinned per monitor; hotplug add/removes it;
each window runs an interactive terminal.
**Checkpoint C (after M3):** spanning + persistence — success criteria 1, 4, 5, 6 met.
**Checkpoint D (after M4):** native-feeling launch/control screen; packaged installer.

**Workflow note:** M1, M2, and T3.1 touch disjoint files and can fan out in parallel in the
`/workflow`. M3 (after T3.1) and M4 are sequential. Recommended: do **M0 → M1 inline** to bank
the proof, then fan **M2 + T3.1** in parallel, then run M3, then M4.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| `node-pty` native ABI mismatch with Electron | Rebuild via `electron-rebuild`/prebuilds; verify in T1.2 immediately — fail fast. |
| Mixed-DPI window pinning on Windows (bounds are DIP relative to primary scale) | Centralize all px↔DIP conversions in `geometry.ts`; verify pinning on the real 3-monitor rig early in T2.2. |
| Same PTY rendered in two windows when a node straddles a seam | Broadcast PTY data to all the canvas's windows; only the focused window sends input; accept transient dual-xterm cost. |
| True multi-monitor behavior isn't CI-testable | Exhaustive **pure** geometry unit tests (T3.1) + a documented manual checklist for cross-display checks. |
| Many live terminals tax the canvas | xterm `webgl` addon; defer off-screen pane virtualization to a later milestone. |
| Renderer security (terminals run arbitrary commands) | `contextIsolation` on, `nodeIntegration` off, validated IPC — enforced from T0.2. |

## Verification discipline

- `npm run typecheck && npm run lint && npm test` green before every commit.
- `geometry.ts` stays pure (no Electron imports) so its suite is the fast correctness backbone.
- Each task's `Verify` step in `tasks/todo.md` is run before the task is checked off.
- Cross-display behavior verified by hand on Blake's 3-monitor setup at Checkpoints B and C.
