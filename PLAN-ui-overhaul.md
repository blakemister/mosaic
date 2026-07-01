---
type: reference
title: Mosaic UI Overhaul — Execution Plan
description: The autonomous execution plan for the Mosaic UI overhaul (shipped in PR #1).
visibility: private
up: /_index.md
created: 2026-06-22
updated: 2026-07-01
---
# Plan: Mosaic UI Overhaul — Autonomous Execution

> STATUS: SHIPPED — executed and merged to main via PR #1 (merge commit 1687de4, 2026-06-22). The run
> proceeded as written (F1 → F6 → F3 → F2 → F4 → F5 → F7) to the recommended ship target; living docs
> were reconciled afterward in commit 1e8c468. Preserved as-is as a historical execution record — the
> forward-looking sections below (Decisions Needing Sign-off, Definition of Done) are not rewritten.

## Overview

This is the **execution companion** to `SPEC-ui-overhaul.md`. The spec defines *what* the seven-feature
Mosaic UI overhaul must do and the numbered acceptance criteria for each feature; this plan defines *how
one autonomous Workflow run builds it* — the dependency graph, the wave/phase structure, the per-feature
quality gate, the bounded fix loop, failure handling, resumability, and the stop point.

Scope is the seven features and the cross-cutting precedence policy in the spec:

| # | Feature | One-line |
|---|---------|----------|
| F1 | Glass + Inter font | `glass.ts` primitive + glass tokens in `theme.ts`, Inter font swap, glass on the four chrome surfaces |
| F2 | Ctrl+click animated focal zoom | `fitNodeCamera` (geometry), `useCameraAnimation.ts`, ctrl-zoom tier in the gate |
| F3 | Shift+drag pan | `isPan()` predicate + capture-phase pointerdown, Shift early-return in `startDrag` |
| F4 | Click-to-raise | `raiseNode` action + reducer, raise dispatch in `CanvasView.tsx` |
| F5 | Minimap | `fitWorldRects` (geometry), pure `Scene -> rects` selector, `Minimap.tsx`, mount in `main.tsx` |
| F6 | View-lock master gate | `Scene.locked` threaded through store/IPC/preload, `locked` early-returns, AppBar toggle |
| F7 | Add-to-canvas menu | `clampMenuAnchor` (geometry), `AddMenu.tsx`, frozen spawn, dismiss hook |

**The single most important constraint** (spec Cross-Cutting X-1/X-2): the interaction precedence order
**`lock > shift-pan > ctrl-zoom > raise > normal-interact`** must be enforced in **ONE place** —
`useCamera.ts`'s `onPointerDown` is the single choke point. Four features rewrite that one listener body.
If they land independently they produce contradictory guards (raise firing on a Shift-press, a missing
`locked` check). git cannot merge a semantic ordering — so the gate is built **once** and **extended**,
never forked.

**The honest reality of parallelism:** very little of this is parallelizable. Two shared files dominate —
`CanvasView.tsx` (touched by 5 of 7 features) and `useCamera.ts` (4 of 7, all rewriting one
`onPointerDown` body) — plus the precedence-ordering constraint git can't resolve. The build is therefore
**effectively serial through two files**, with parallelism extracted only at the edges (new-file drafting,
disjoint pure helpers, and the one genuinely file-disjoint wave-3 pair).

**Endpoint:** a reviewed, committed, build-passing `feat/ui-overhaul` branch — stopping **before** any
irreversible release step.

---

## Dependency & Parallelism Map

### Foundation layer

Two things must precede everything else. They are independent of each other, so together they form the
single foundation wave.

**(1) The `glass.ts` primitive + glass tokens (part of F1).**
A **hard build dependency**, not soft. New file `src/renderer/styles/glass.ts` exports the pure
`glassPanel(opts) -> CSSProperties` helper + the `GLASS_CSS` block, plus the new glass tokens
(fill alpha, blur, saturate, specular, sheen) added to `src/renderer/styles/theme.ts`. F5 (Minimap, F5-D2)
and F7 (AddMenu, F7-D5) both **consume** this primitive. F7 has an explicit inline-glass fallback
(the `AppBar.tsx:145-147` pattern + `@supports`) so it *can* start before `glass.ts` lands, but F5-D2
states the map panel **is** a glass panel via `glassPanel()`/`GLASS_CSS`. Building `glass.ts` + tokens
first removes a rework loop and lets F1's contrast invariant (F1-7) be authored once.
The **Inter font swap** (`theme.ts:31` one-line change + `@fontsource/inter` import in `main.tsx`) is part
of F1 and is the lowest-risk, independently-shippable slice — it lands in the same foundation wave with no
conflict surface beyond `theme.ts`/`main.tsx`/`package.json`.

**(2) The shared capture-phase pointerdown gate refactor in `useCamera.ts` (Cross-Cutting X-1 + X-2).**
Today `useCamera.ts:92` binds `onPointerDown` in the **bubble** phase, and the gate at `:37` is a single
bubble-phase guard (`if (e.target !== el && e.button !== 1) return;`). Features 2/3/6/7 **all** rewrite
this same listener. The spec is explicit (X-1): "this order is enforced in ONE place." So the gate must be
refactored **once** — converted to capture phase, with the full precedence skeleton
`lock > shift-pan > ctrl-zoom > raise > normal` and the `stateRef` threading for `locked` plus the
`onCtrlZoomNode`/`closeMenu` callback slots **stubbed in** — before F2/F3/F6/F7 fill in their tiers. This
refactor is owned by whichever stream lands first — logically **F6 (lock)**, since lock is the top of the
order and is pure infrastructure (`Scene.locked` + `setLocked` + IPC + preload + the useCamera/CanvasView
gates + AppBar toggle).

### Wave table

| Wave | Contents | Parallelizable | Rationale |
|------|----------|:--------------:|-----------|
| **1 — Foundation** | **(a)** F1 in full: `@fontsource/inter` dep + import (`main.tsx`, `package.json`), `font.sans` swap (`theme.ts:31`), new glass tokens (`theme.ts`), NEW `glass.ts`, apply glass to the four chrome surfaces (`AppBar.tsx` `styles.bar`/`chip`/`chipNew`/`pip`, `TitleBar.tsx` `styles.brand`), contrast/theme/glass unit tests. **(b)** The shared pointerdown-gate refactor in `useCamera.ts` (capture phase, pure `isPan()`, thread `locked` through `stateRef`, stub the precedence skeleton + `onCtrlZoomNode`/`closeMenu` slots), bundled with F6 lock plumbing (`Scene.locked` + `setLocked` + IPC + preload + gates + AppBar toggle). | **No** (downstream); **two concurrent agents within the wave** | Serial w.r.t. everything downstream: `glass.ts` + tokens are consumed by F5/F7; the gate refactor is the substrate F2/F3/F7 build on. The F1-glass sub-task and the F6+gate sub-task touch **different** files (`theme.ts`/`main.tsx`/`AppBar.tsx`/`TitleBar.tsx`/`glass.ts` vs `useCamera.ts`/`CanvasView.tsx`/`canvas.ts`/`canvas-store.ts`/`types.ts`/`ipc.ts`/preload), so they **can** run as two concurrent agents. Only shared files: `theme.ts` (F1 adds tokens, F6 adds none — near-zero conflict) and `AppBar.tsx` (F1 glasses surfaces, F6 adds a lock chip — small, different clusters). Treat as "two concurrent foundation agents, then everyone waits." |
| **2 — Gate-mutating cluster** | F2 (NEW `fitNodeCamera` in `geometry.ts`, NEW `useCameraAnimation.ts`, ctrl-zoom tier into the wave-1 skeleton, `startDrag` ctrlKey guard). F3 (`isPan()` shiftKey widening + capture-phase selection suppression, Shift early-return in `startDrag` + grabbing cursor). F7 (NEW `AddMenu.tsx`, NEW `clampMenuAnchor` in `geometry.ts`, repurpose `onDoubleClick` + menu state/spawn/render, wire `closeMenu` dismiss into the gate). | **No** (mutually); NEW files + helpers **yes** ahead of wiring | F2/F3/F7 all edit **both** `useCamera.ts` (`onPointerDown` precedence body) **and** `CanvasView.tsx` (`startDrag`/`onDoubleClick`). Three streams mutating the same two functions = guaranteed conflicts and contradictory guards. They serialize through those two files in precedence order: **F3 (shift-pan, owns `isPan` + capture suppression) -> F2 (ctrl-zoom, slots above pan) -> F7 (menu dismiss at top + `onDoubleClick`)**. `geometry.ts` is shared but disjoint additive exports (low conflict). NEW files (`useCameraAnimation.ts`, `AddMenu.tsx`) are conflict-free and can be authored in parallel ahead of integration; only the useCamera/CanvasView wiring serializes. |
| **3 — Disjoint pair** | F4 (`raiseNode` action + reducer case in `canvas.ts`, wrapper `onPointerDown` + `startDrag` raise-dispatch in `CanvasView.tsx`, canvas-reducer/canvas-view unit tests, raise e2e). F5 (NEW `fitWorldRects` in `geometry.ts`, pure `Scene -> rects` selector, NEW `Minimap.tsx`, mount as 3rd overlay sibling in `main.tsx`). | **Yes** | F4 and F5 are the cleanest pair to parallelize — file-disjoint in their hot surfaces. F5's footprint (`geometry.ts` additive, pure selector, NEW `Minimap.tsx`, one `<Minimap>` line in `main.tsx`) touches **neither** `useCamera.ts` **nor** `CanvasView.tsx` interaction code (it only READS view/nodes). F4 touches `canvas.ts` (raise reducer) and `CanvasView.tsx`. Only shared file is `geometry.ts` (F5 adds `fitWorldRects`, F4 adds nothing). **Caveat:** F4 edits `CanvasView.tsx` (`startDrag` + node wrapper) which wave-2 features also edited, so F4 must come **after** wave-2's `CanvasView.tsx` settles — hence wave 3, not wave 2. F4's raise gate must be consistent with the wave-1 precedence skeleton (skip on shiftKey/ctrlKey/locked). Once wave 2 has stabilized `CanvasView.tsx`, F4 and F5 run truly concurrently. |

### Shared-file bottlenecks

- **`src/renderer/canvas/CanvasView.tsx`** — touched by F2 (`startDrag` ctrl guard), F3 (`startDrag` shift
  return + grabbing cursor), F4 (node-wrapper `onPointerDown` + `startDrag` raise dispatch), F6 (`locked`
  gates in `onDoubleClick`/`startDrag` + cursor), F7 (`onDoubleClick` repurpose + menu state/render).
  **FIVE of seven** features edit this file, **FOUR** edit the **same two functions** (`startDrag`,
  `onDoubleClick`). This is the **#1 serialization bottleneck** and **#1 merge-conflict risk**.
- **`src/renderer/canvas/useCamera.ts`** — touched by F2 (ctrl-zoom tier), F3 (`isPan` widening +
  capture-phase suppression), F6 (`locked` early-returns + `stateRef` threading + capture-phase
  conversion), F7 (`closeMenu` dismiss at top). **FOUR** features rewrite the single `onPointerDown` body.
  Spec mandates ONE choke point (X-1/X-2) — cannot be split. Refactor once (wave 1), fill in serially.
- **`src/shared/geometry.ts`** — F2 (`fitNodeCamera`), F5 (`fitWorldRects`), F7 (`clampMenuAnchor`).
  Three features but all **disjoint additive pure-function exports** at the bottom — low real conflict.
  Only risk is import-line / `geometry.test.ts` churn; manage by appending + keeping each helper's tests
  in its own `describe` block.
- **`src/shared/canvas.ts`** — F4 (`raiseNode` action + reducer case), F6 (`Scene.locked` field +
  `createScene` default, NO `CanvasAction` change). Different regions (CanvasAction/reducer vs
  Scene/createScene) -> low conflict, but both edit the type-heavy core. Sequence F6's Scene change first,
  then F4's action.
- **`src/main/canvas-store.ts`** — F6 only in practice (add `#locked` + `setLocked` + scene getter).
  F4's spec explicitly says "no changes needed" (dispatch is action-generic). **Single-owner (F6)**, not a
  real bottleneck.
- **`src/renderer/styles/theme.ts`** — F1 only (font swap + new glass tokens). F5/F6/F7 only READ tokens.
  Effectively single-owner; a genuinely new color is **Ask-first**.
- **`src/renderer/main.tsx`** — F1 (`@fontsource/inter` imports, top) and F5 (`<Minimap>` as 3rd overlay
  sibling, `:36-39`). Two disjoint regions; F1 in wave 1, F5 in wave 3 — never collide in time.
- **`src/renderer/styles/glass.ts` (NEW)** — created by F1, consumed by F5 + F7. Single creator, two
  read-only consumers -> a build-**order** dependency, not edit contention.
- **`src/shared/types.ts`** — F6 only (`CanvasChannel.SetLocked` + `MosaicApi.canvas.setLocked`).
  Single-owner. `src/main/ipc.ts` + `src/preload/api.ts` likewise F6-only single-owner.

### Parallel-safe sets

- **`{F4 click-to-raise, F5 minimap}`** — the only genuinely file-disjoint pair among interaction features.
  F5's hot footprint shares **no** file with F4's except `geometry.ts` (F5 adds, F4 adds nothing). Safe to
  run concurrently — **after** wave 2 stabilizes `CanvasView.tsx`.
- **`{F1-font-slice, F6-lock-plumbing}`** within the foundation wave — F1 in
  `theme.ts`/`main.tsx`/`AppBar.tsx`/`TitleBar.tsx`/`glass.ts`/`package.json`; F6 in
  `canvas.ts`/`types.ts`/`canvas-store.ts`/`ipc.ts`/`api.ts` + the useCamera/CanvasView gate refactor. Only
  overlaps: `theme.ts` (F6 adds no tokens) and `AppBar.tsx` (F1 styles existing surfaces, F6 adds a new
  chip to the right cluster) — a real but small overlap. Manage as two agents with a final `AppBar.tsx`
  reconcile, or serialize the `AppBar.tsx` edits.
- **NEW-file authoring is embarrassingly parallel** regardless of wave: `useCameraAnimation.ts` (F2),
  `AddMenu.tsx` (F7), `Minimap.tsx` (F5), `glass.ts` (F1) can all be drafted as standalone modules
  concurrently; only their **wiring** into `useCamera.ts`/`CanvasView.tsx`/`main.tsx` must respect the
  serialization. Splitting "write the module" from "wire it in" is the main parallelism lever.
- **Pure-helper authoring in `geometry.ts`** (`fitNodeCamera` F2, `fitWorldRects` F5, `clampMenuAnchor` F7)
  + their unit tests — disjoint additive exports, written concurrently as long as the final append/merge
  into `geometry.ts` / `geometry.test.ts` is coordinated (append-only, separate `describe` blocks).

### Serialized chains

- **CHAIN A — `useCamera.ts` `onPointerDown` choke point** (dominant serial chain):
  wave-1 gate refactor (capture-phase + precedence skeleton + `locked` threading, owned by F6)
  **-> F3** (`isPan` widening + shiftKey + capture-phase xterm-selection suppression)
  **-> F2** (ctrl-zoom tier slotted **above** the pan gate + `onCtrlZoomNode` callback)
  **-> F7** (`closeMenu` dismiss at the **top**, before the pan gate).
  Order forced by the precedence policy itself **and** the single-file constraint. Each step rebases on the
  previous; they cannot interleave.
- **CHAIN B — `CanvasView.tsx` `startDrag` + `onDoubleClick` + node render** (lockstep with Chain A):
  F6 (`locked` early-returns in `startDrag`/`onDoubleClick` + cursor)
  **-> F3** (`startDrag` shiftKey early-return + grabbing cursor)
  **-> F2** (`startDrag` ctrlKey guard)
  **-> F7** (`onDoubleClick` repurposed to open menu + `AddMenu` render + spawn handler)
  **-> F4** (node-wrapper `onPointerDown` raise + raise-dispatch at top of `startDrag`).
  **F4 is last** on this chain: it layers its raise gate on top of the already-settled lock/shift/ctrl
  guards, and its node-wrapper handler must not break the capture gate. `startDrag` accretes guards from
  **four** features in sequence — the single most contended function in the codebase.
- **CHAIN C — `canvas.ts` shared core**: F6 (add `Scene.locked` + `createScene` default) **-> F4** (extend
  `CanvasAction` union with `raiseNode` + add reducer case). Light chain (different regions) but sequence
  the Scene-shape change before the action change to avoid fighting over the type block / import region.
- **CHAIN D — `geometry.ts` additive helpers** (NOT a hard chain — disjoint exports — but treat as
  append-only coordinated sequence): `fitNodeCamera` (F2) | `fitWorldRects` (F5) | `clampMenuAnchor` (F7).
  Any order; just don't let two agents write the file simultaneously without a merge step.

### Worktree recommendation

Use a **SINGLE shared working tree with strictly serialized waves** for the interaction features — **NOT**
worktree-per-feature. Worktree isolation pays off only when footprints are mostly disjoint so merges are
clean. Here the opposite holds: FIVE of seven features edit `CanvasView.tsx` and FOUR rewrite the SAME
`onPointerDown` body and the SAME `startDrag`/`onDoubleClick`. Worktree-per-feature would defer conflicts
to a brutal merge phase — hand-reconciling four contradictory versions of `startDrag` and the precedence
gate, exactly the "contradictory guards" failure the spec warns about (X-1). The precedence order is a
**semantic** merge constraint git cannot resolve. Far safer to build the choke point once on the branch
(wave 1) and have each subsequent feature rebase onto the settled gate, integrating its tier in precedence
order.

**Recommended hybrid:** (1) one main tree for the wave-1 foundation and all `CanvasView.tsx`/`useCamera.ts`
wiring, edited serially; (2) optionally short-lived worktrees **only** for the conflict-free NEW-file
modules (`useCameraAnimation.ts`, `AddMenu.tsx`, `Minimap.tsx`) and the disjoint additive `geometry.ts`
helpers + their unit tests — draft those in isolation while the main tree's gate is being built, then merge
each new file in (trivial, no overlap) and do the useCamera/CanvasView wiring on the branch. The one place
real worktree parallelism is safe end-to-end is wave 3's `{F4, F5}` pair (file-disjoint). **Net: ~80% of
this work is forced serial through two files; reach for worktrees only for new-file drafting and the F4/F5
wave-3 pair.**

---

## Per-Feature Task Graph

Build order (dependency-resolved): **F1 -> F6 -> F3 -> F2 -> F4 -> F7 -> F5**. (F5 is independent of the
gate cluster and depends only on F1; it is placed after F4 in the commit order so `geometry.ts` stays
conflict-free, but it could equally run in a worktree alongside the wave-3 pair.)

| Feature | Depends on | Task | Primary files | Acceptance | Verify spec |
|---------|-----------|------|---------------|:----------:|------------|
| **F1** | — | `glass.ts` + Inter font + glass on chrome surfaces | `src/renderer/styles/glass.ts`, `src/renderer/shell/AppBar.tsx` (+ `theme.ts`, `main.tsx`, `TitleBar.tsx`, `package.json`) | F1-1..11 | `chrome-glass` |
| **F6** | F1 | `locked` master gate + snapshot + AppBar toggle (owns the capture-phase gate refactor + precedence skeleton) | `src/renderer/canvas/useCamera.ts`, `src/shared/canvas.ts` (+ `canvas-store.ts`, `types.ts`, `ipc.ts`, `preload/api.ts`, `AppBar.tsx`, `CanvasView.tsx`) | AC1..15 | `view-lock` |
| **F3** | F6 | `isPan()` + capture-phase pointerdown + `startDrag` Shift early-return + grabbing cursor | `src/renderer/canvas/useCamera.ts`, `src/renderer/canvas/CanvasView.tsx` | AC1..12 | `canvas-sync` |
| **F2** | F6, F3 | `fitNodeCamera` + `useCameraAnimation` + ctrl-zoom tier (local-only animation, one final `setCamera`) | `src/shared/geometry.ts`, `src/renderer/canvas/useCameraAnimation.ts` (+ `useCamera.ts`, `CanvasView.tsx`) | F2-A1..10 | `ctrl-zoom` |
| **F4** | F6, F3, F2 | `raiseNode` reinsert + dispatch (no-op-broadcast guard) | `src/shared/canvas.ts`, `src/renderer/canvas/CanvasView.tsx` | AC1..10 | `raise` |
| **F7** | F1, F6, F4 | `clampMenuAnchor` + `AddMenu` + frozen spawn + dismiss hook | `src/shared/geometry.ts`, `src/renderer/canvas/AddMenu.tsx` (+ `useCamera.ts`, `CanvasView.tsx`) | F7-1..17 | `add-menu` |
| **F5** | F1 | `fitWorldRects` + display-only `Minimap` (memoized, reads view/nodes only) | `src/shared/geometry.ts`, `src/renderer/canvas/Minimap.tsx` (+ `main.tsx`) | F5-AC1..9 | `minimap` |

**Dependency notes:**
- F6 depends on F1 because the AppBar lock toggle is styled against F1's glass chrome (and F6 owns the
  capture-phase gate refactor everything else extends).
- F3/F2/F4/F7 all depend transitively on F6 (the gate skeleton) and are ordered by the precedence policy:
  shift-pan before ctrl-zoom before raise; menu-dismiss sits at the top before the pan gate but is wired
  last (F7) because it also depends on F4's insertion-order semantics.
- F5 depends only on F1 (`glass.ts`) — fully independent of the gate cluster.

---

## Pipeline Architecture

One long autonomous Workflow run, **8 phases**, fan-out only where the dependency graph allows.

### Phase structure

- **Phase 0 — Preflight (single agent, BARRIER).** Branch off `main` (`feat/ui-overhaul`). Verify baseline
  is green on the **actual** gate commands before any change: `npm ci`, `npm run typecheck`, `npm run lint`,
  `npm test`, and one `npm run build` (electron-vite) to confirm node-pty / native deps compile. Snapshot
  baseline pass/fail so later regressions are attributable. **If baseline isn't green, HALT** (decision
  point) — never build on a red tree.
- **Phase 1 — F1 Glass + font (single agent, NO fan-out).** F1 is the foundation: creates `glass.ts`
  (consumed by F5+F7) and the only new dependency (`@fontsource/inter`, an Ask-first item, pre-approved per
  the deps decision). Ship it first and alone. Per-feature gate, commit.
- **Phase 2 — F6 View-lock (single agent, BARRIER).** F6 is the master gate of the precedence policy. It
  adds the `locked` boolean threaded through Scene/store/IPC/preload **and** installs the first `locked`
  early-returns in `useCamera.onPointerDown`/`onWheel` and `CanvasView`. Building it second stands up the
  shared gate skeleton in `useCamera.ts` that F2/F3/F4/F7 extend. This is a deliberate inversion of spec
  *presentation* order: F6 is the lowest-risk way to stand up the choke point because it only adds
  early-returns, no capture-phase listener yet. Per-feature gate, commit.
- **Phase 3 — Pointer-gate cluster (SEQUENTIAL on one branch, NOT parallel worktrees).** F2 ctrl-zoom, F3
  shift-pan, F4 raise all rewrite the SAME capture-phase pointerdown handler + the same `startDrag`. Order:
  **F3** (converts the listener to capture-phase + `isPan` predicate — the load-bearing infra)
  **-> F2** (adds ctrl-zoom tier above the pan gate + `useCameraAnimation.ts`)
  **-> F4** (adds raise tier, lowest precedence, the no-op-broadcast guard).
  Each is a separate commit; each **extends** the single gate rather than forking it. **NO fan-out** —
  these conflict by construction.
- **Phase 4 — F5 Minimap (single agent).** Read-only overlay; depends on F1's `glass.ts` but touches
  `geometry.ts` (`fitWorldRects`) + new `Minimap.tsx` + `main.tsx` mount — no pointer-gate contention.
  Could run parallel to Phase 3 in a worktree if `geometry.ts` edits are partitioned, but recommended
  sequential-after-Phase-3 to keep `geometry.ts` conflict-free and the run simple. Per-feature gate,
  commit.
- **Phase 5 — F7 Add-menu (single agent, LAST feature).** Depends on F4 (new node must be highest via
  insertion order), F1 (glass card), and the F7-D7 dismiss hook at the TOP of `useCamera.onPointerDown` —
  so it lands after the gate cluster is final. Adds `clampMenuAnchor` to `geometry.ts` + `AddMenu.tsx`.
  Per-feature gate, commit.
- **Phase 6 — Integration barrier (single agent).** With all 7 committed, run the FULL gate once on the
  combined branch: typecheck + lint + full `npm test` + full `npm run test:e2e` (electron-vite build &&
  playwright). Reconcile the precedence order end-to-end (the spec's X-1 risk: independently-landed guards
  can contradict). This is where cross-feature interactions surface (Shift+Ctrl both held,
  lock-while-animating).
- **Phase 7 — Ship-prep barrier (single agent).** `/review` across the whole diff, `/simplify` pass,
  regenerate the audit-style summary, leave a clean committed build-passing branch. **STOP before any
  irreversible release step.**

Fan-out is intentionally minimal: the spec's hot-file map (`useCamera.ts` in F2/F3/F6/F7; `CanvasView.tsx`
in 5 features) means naive parallelism produces guaranteed merge conflicts in the precedence gate. The
parallelism that exists is **inside** each phase's gate (typecheck/lint/unit can run concurrently) and in
Phase 7's review (multi-axis review personas fan out). The features themselves are a dependency chain, not
a fan.

### Per-feature gate

Run after EACH feature, in this fixed order. **Fail-fast:** stop at the first red, enter the fix loop, do
not proceed to the next stage until the current one is green.

1. **typecheck** — `npm run typecheck` (tsc --noEmit ×2: `tsconfig.node.json` for main+preload,
   `tsconfig.web.json` for renderer). Catches IPC-contract and Scene/Camera type drift cheaply. **0 errors.**
2. **lint** — `npm run lint` (`eslint . --ext .ts,.tsx`). **0 errors**; new warnings reviewed, not
   auto-suppressed.
3. **unit** — `npm test` (vitest run, node env, **NO jsdom**). For features with pure helpers (F2
   `fitNodeCamera`, F3 `isPan`, F4 `raiseNode` reducer, F5 `fitWorldRects`, F6 `setLocked`/`setEntered`
   store + canvas-gates, F7 `clampMenuAnchor`) this is the **primary** gate. Geometry helpers **MUST**
   assert **absolute** results with `scaleFactor ∈ {1, 1.25}`, non-zero `physicalOffset`, `zoom !== 1`
   (X-4 / lessons #1) — a round-trip alone does **not** count as green.
4. **relevant e2e** — `electron-vite build && playwright test <feature>.spec.ts` for **only** this
   feature's spec(s) + the regression specs it could break (e.g. F1/F3/F4 re-run `canvas-sync.spec.ts`; all
   pointer features re-run `terminal.spec.ts` to prove xterm survives). Full e2e deferred to the Phase 6
   barrier to save time/flake exposure per feature. e2e requires the build step first (playwright launches
   the built `out/main/index.js`).
5. **code review** — `/review` on the feature's diff: correctness, the numbered acceptance criteria
   (F1-1..F7-17), boundary violations (no `TerminalPane` edits, no per-node glass, no per-frame
   `setCamera`, no z-index escaping the world container, no swallowed errors).
6. **simplify** — `/simplify` on the diff: reuse, dead code, premature abstraction, token-source-of-truth
   adherence. **Quality-only**; must not introduce behavior change (re-run stages 1-4 after if it edits).

**"GREEN" before commit** = stages 1-3 pass with zero errors; stage 4's targeted e2e passes (or is
explicitly quarantined with a logged reason + a re-run in Phase 6 — see Failure handling); stage 5 review
has no unaddressed correctness/boundary findings; stage 6 simplify applied and re-verified. **Only then:**
`git add` the specific feature files (**never** `git add -A` — secrets/native artifacts) and commit with the
repo's conventional style (e.g. `feat(canvas): ...`). One feature == one (or few) coherent commit(s).

### Fix loop (bounded retries)

On any gate stage failing, enter a bounded diagnose-fix-rerun loop scoped to the failing stage.

```
LOOP (max 3 attempts per stage, per feature):
  1. Capture the exact failure (tsc error + file:line, eslint rule,
     vitest assertion diff, playwright trace/screenshot, review finding).
  2. Diagnose root cause — fix the CODE, never the gate.
     Forbidden: deleting/skipping a failing test, loosening tsconfig
     strictness, eslint-disable to pass, widening a tolerance to mask a
     wrong-but-invertible transform (the lessons #1 trap), or weakening an
     acceptance assertion. Removing a failing test requires explicit human
     approval (Global Boundary "Never").
  3. Re-run the failing stage. If green, resume the gate from the NEXT
     stage (a fix can regress an earlier stage, so a code change always
     re-runs typecheck + lint + unit before re-attempting e2e).
```

**Retry budget:** 3 code-fix attempts per stage. **e2e flake gets a separate policy** (see Risk register):
a failing e2e is re-run up to 2× to distinguish flake from real failure **before** consuming a fix attempt;
2 clean passes out of 3 with no code change = flake -> quarantine + log, continue. A **token-budget bound**
(human-set) also caps the loop globally: when the run approaches budget mid-loop, checkpoint (commit WIP or
stash with a note) and hand back rather than burning the remainder.

The loop is bounded on **three axes** — per-stage attempt count (3), e2e flake re-runs (2), and the global
token budget — so it can never spin forever. Exhausting any axis triggers Failure handling.

### Integration strategy

**Sequential commits on ONE branch (`feat/ui-overhaul`), NOT git worktrees.** Rationale grounded in the
spec's hot-file map:

- `useCamera.ts` touched by F2/F3/F6/F7; `CanvasView.tsx` by F2/F3/F4/F6/F7; `geometry.ts` by F2/F5/F7;
  `canvas.ts` + `canvas-store.ts` by F4/F6; `main.tsx` + `AppBar.tsx` by F1 + others. Five of seven
  features collide in the precedence gate. Worktree parallelism would conflict in the single most
  bug-prone, semantically-coupled code in the repo, and the merge would re-derive the exact ordering by
  hand — defeating the isolation. The spec is explicit (X-1): the order must be "enforced in ONE place" and
  "reconciled before merge."
- **Build the cross-cutting useCamera gate ONCE, then EXTEND it.** Concrete sequence: F6 installs `locked`
  early-returns at the top of `onPointerDown`/`onWheel` (master gate, no capture listener yet). F3 converts
  the container pointerdown listener to **CAPTURE PHASE** and extracts the pure `isPan` predicate (the
  load-bearing infra that lets the gate beat xterm + header `stopPropagation`). F2 inserts the ctrl-zoom
  tier **above** the pan gate. F4 adds the raise tier (lowest precedence) + the reducer no-op guard. F7
  hangs the menu-dismiss side-effect at the very top, before the pan gate, falling through. Each commit
  adds exactly one tier to the SAME function in the agreed order — never a parallel fork to merge.
- The shared `startDrag` in `CanvasView.tsx` accretes guards the same way: F6 adds `if (locked) return`, F3
  adds `if (e.shiftKey) return`, F2 adds `if (e.ctrlKey) return`, F4 adds the explicit `raiseNode` dispatch
  at the top. Sequential commits make each guard a reviewable one-liner; parallel branches make them a
  three-way conflict.
- `geometry.ts` (pure append-only helpers) and the F5 minimap files are the **only** genuinely independent
  surface. If wall-clock mattered, F5 could run in a worktree merged at the Phase 4 barrier — but for one
  autonomous run optimizing correctness over latency, keeping it sequential avoids any `geometry.ts`
  conflict and keeps the run trivially resumable.

**Net: ONE branch, ordered commits `F1 -> F6 -> F3 -> F2 -> F4 -> F5 -> F7`, each extending shared
infrastructure rather than re-implementing it.**

### Failure handling

Default policy is **feature-scoped, not run-scoped**: a feature that exhausts its retry budget does not
necessarily kill the whole run.

After N retries exhausted on a feature's gate stage:
- The feature is **reverted** to its last green state (`git reset` to the prior feature's commit, or
  discard the WIP — per-feature commits make this clean), recorded as **SKIPPED** with captured failure
  evidence (failing stage, error, attempts made).
- The run **continues** to the next feature **only if** that feature does not depend on the skipped one.
  Dependency edges: F5 and F7 depend on F1's `glass.ts`; F7 depends on F4's insertion order and the
  F3-built capture gate; F2/F3/F4 depend on F6's gate skeleton. If a depended-upon feature is skipped, its
  dependents are also skipped (and reported), and the run proceeds to any independent remainder.
- **Special case:** if F6 (master gate) or F3 (capture-phase infra) fails irrecoverably, **HALT** the
  pointer-gate cluster entirely — the precedence policy can't be partially correct (X-1). F1 and a
  display-only subset may still be shippable; surface that as the partial result.

**Rollback granularity is per-feature** via per-feature commits: skipping feature K never disturbs features
1..K-1 already committed and green. The run always ends by handing back the branch at its last all-green
commit boundary, plus a report listing: shipped features, skipped features with reasons, and quarantined
e2e specs to re-run manually.

A **non-feature failure** (baseline red in Phase 0, the build itself breaking, native node-pty failing to
compile) **HALTS immediately** and hands back — those are environmental and not fixable by retrying the
feature.

### Resumability

Per-feature commits are the resumability unit. The branch advances one green commit per feature in the
fixed order `F1 -> F6 -> F3 -> F2 -> F4 -> F5 -> F7`, so the branch HEAD always names exactly how far the
run got and every commit is build-passing (the gate guarantees it before committing).

If the run is interrupted (token budget hit, crash, manual stop, checkpoint), resume by:
- Reading the branch log: the last commit identifies the last completed feature; resume at the next feature
  in the order.
- Re-using Workflow `resumeFromRunId` to restart the SAME run from its last checkpoint/phase boundary
  rather than re-planning from scratch — the orchestrator re-enters at the phase after the last committed
  feature, re-reads branch state, and continues the gate -> fix -> commit loop. Because each phase ends on
  a committed boundary, `resumeFromRunId` never redoes completed, already-green work.
- Mid-feature interruptions (before a feature's commit) are discarded cleanly because nothing was committed
  — the resume re-does that one feature from its starting commit, which is safe and idempotent (the
  feature's files are deterministic given the prior commit).

Checkpoints sit at every phase barrier (after Phase 0 preflight, after each feature commit, after the
Phase 6 integration barrier, after Phase 7 ship-prep) so `resumeFromRunId` has frequent, clean re-entry
points. The token-budget bound triggers a graceful checkpoint-and-handback (commit WIP-as-marker or stash
with a note) rather than a hard stop mid-edit.

---

## Risk Register

| # | Risk | Mitigation |
|---|------|-----------|
| 1 | **electron-vite build gates e2e** (`test:e2e = electron-vite build && playwright`) and package; a build break (TS error in main, bad import, native binding) blocks every downstream e2e and ship, and the build is slow per-feature. | Run one full build in Phase 0 to confirm baseline. Per-feature, prefer typecheck (fast) as the cheap proxy; run the full build+e2e only for the feature's targeted specs. Defer the FULL e2e to the Phase 6 barrier. Treat a build failure as a **HALT-class** (environmental) event, not a feature-retry. |
| 2 | **Native node-pty** (1.1.0, ConPTY) is a production dep in main; it must compile/load for build, package (electron-builder NSIS), and any e2e launching the real app. ABI / electron-rebuild surprises or a cosmetic AttachConsole error can look like a failure. | Confirm node-pty loads in Phase 0's build + a single app launch. Per memory (`node-pty-electron-abi`): N-API prebuilds need no electron-rebuild and the AttachConsole error is **cosmetic** — don't chase it as a fix. **NEVER touch `TerminalPane`/`usePty`/pty IPC** (hard spec boundary). If pty fails to load, **HALT** — environmental. |
| 3 | **Playwright + Electron e2e flakiness**: serial (`workers=1`), launches a real frameless multi-window app via `_electron`, uses `MOSAIC_FAKE_DISPLAYS` injection; timing/focus/multi-window races and headless-vs-headed differences cause intermittent failures that could trap the fix loop. | Separate flake policy from the fix budget: re-run a failing spec up to 2× before spending a code-fix attempt; 2/3 clean with no code change = flake -> quarantine + log + re-run in Phase 6. Poll state via the existing `__canvasState`/`__diag`/`__terminals` seams with expect timeouts (config already 20s) rather than fixed sleeps. Keep `workers=1`. A persistently-failing spec after the budget is a SKIP-with-evidence, not an infinite loop. |
| 4 | **Shared-file conflicts in the precedence gate** (`useCamera.ts` in F2/F3/F6/F7, `CanvasView.tsx` in 5 features, `startDrag` guards): independently-landed guards can contradict the order (e.g. raise firing on a Shift-press) — the spec's X-1 single-most-important contract. | Sequential single-branch commits in dependency order `F6 -> F3 -> F2 -> F4 -> F7`, each **EXTENDING** the one gate (no worktree fork to merge). Phase 6 barrier explicitly re-validates the full order end-to-end (lock beats shift beats ctrl beats raise beats normal) including combined modifiers. `canvas-gates.test.ts` asserts the precedence as a pure predicate. |
| 5 | **Glass must read as glass over the FLAT `#0b0d12` void** with nothing behind to refract; and contrast on now-translucent panels must clear WCAG AA. Easy to ship invisible glass or fail AA (the `textDim ~5.3:1` claim is unverified against the final alpha). | F1-D2 bakes a fixed self-supplied sheen **into** the panel (chrome-only, never `color.bg`). Enforce via the new `contrast.test.ts` unit (compute ratio from tokens, assert ≥ 4.5:1) and the `chrome-glass` e2e computed-style check (non-zero backdrop blur AND a sheen background distinct from `color.barFill`). **Never** apply glass to `TerminalPane`/world/per-node (perf boundary). |
| 6 | **No-jsdom unit constraint**: vitest runs node env with NO jsdom/RTL, so component-DOM behavior (pointer-events, computed glass styles, event ordering, xterm survival, menu open/dismiss, focus trap) **cannot** be unit-tested — only pure modules can. Adding jsdom/RTL is Ask-first. | Keep all testable logic in pure helpers (`fitNodeCamera`, `isPan`, `raiseNode`, `fitWorldRects`, `clampMenuAnchor`, `shouldRaiseOnPointerDown`, the `Scene -> rects` selector) unit-tested with absolute assertions; push every DOM-level assertion to Playwright e2e (the spec already routes them there). **Do NOT introduce jsdom mid-run** — Ask-first; flag it as a decision if the agent thinks it's needed. |
| 7 | **Ask-first items hit mid-run could stall an autonomous agent**: `@fontsource/inter` (the one approved dep), and any temptation to add jsdom / a tween lib, bump `PersistedLayout VERSION`, change IPC/CanvasAction/Camera/Scene shape beyond spec, or touch `color.bg`. | Pre-approve `@fontsource/inter` as part of run sign-off (the single sanctioned dependency). Encode all other Ask-first items as **HARD STOPS**: if the agent concludes one is needed, it checkpoints and hands back for a decision — **never** silently adds a dep or bumps VERSION. |
| 8 | **Per-frame `setCamera` IPC fan-out**: F2's animation or F5's minimap could naively dispatch `setCamera` ~60×/s, fanning a full Scene to N windows and blowing the < 16ms sync budget. | F2 animates **LOCALLY** via direct ref writes to the world-container transform + grid background-position, committing exactly **ONE** final `setCamera` (asserted by F2-A6: exactly one `setCamera` per ctrl-click). F5 memoizes fit on `[nodes, monitors, mapBox]`, recomputing only the 4-number viewport rect. Review stage explicitly checks for any `setCamera` inside a rAF loop. |
| 9 | **Windows run friction**: PowerShell-primary shell, paths with spaces (`Terminal infinite canvas`), and the no-CI/no-git-hooks repo means the gate is enforced only by the orchestrator, not by infra. | Always quote paths; use absolute paths; **the orchestrator IS the gate** (run the commands explicitly — there is no pre-commit hook). Use npm scripts verbatim (`dev`/`build`/`typecheck`/`lint`/`test`/`test:e2e`/`package`) so behavior matches the spec's Commands. |

---

## Ship Strategy

| Option | What it does | Tradeoff |
|--------|-------------|----------|
| **Local build + package only** | `npm run build` (+ optional `npm run package` -> electron-builder NSIS installer) on the branch, no VCS publish. | Proves it compiles and installs, but leaves nothing reviewable in the remote and produces a native artifact (slow, Windows-signing caveats); least collaborative, not resumable by others. |
| **Commit on branch (no PR)** | Land the 7 green per-feature commits on `feat/ui-overhaul` locally. | Full history + resumability, zero remote/CI exposure; reviewer must pull the branch. The safe minimum and the natural output of the per-feature-commit design. |
| **Open PR (RECOMMENDED)** | Push `feat/ui-overhaul` and open a draft/ready PR to `main` with the spec's acceptance criteria as the checklist and the gate results in the body. | Maximally reviewable, reversible, triggers any future CI, lets Blake do the final human review before merge; stops cleanly **before** irreversible merge. Best balance of done-ness and safety. |
| **Merge to main** | Squash/merge the PR. | Ships to the default branch; reversible only via revert. Should require a human approving the PR first — **not** an autonomous step. |
| **Full release** | Tag, build the NSIS installer via electron-builder, publish a GitHub Release. | Fully irreversible (public artifact + tag), needs signing/versioning decisions; explicitly **out of scope** for the autonomous run — hand back before this. |

**Recommendation: Open PR to main.** Maximally reviewable and reversible, honors "stop before any
irreversible release step," and still delivers a complete, build-passing, reviewed branch for Blake's final
merge call.

---

## Decisions Needing Sign-off

Each has a recommendation; the run proceeds on the recommendation unless overridden.

1. **Ship target** — Where should the autonomous run stop and hand back?
   - *Commit on branch* — 7 green commits, local only. Safe minimum, no remote exposure.
   - *Open PR to main* **(recommended)** — push branch + open PR with acceptance-criteria checklist and
     gate results. Reviewable, reversible, stops before merge.
   - *Merge to main* — open AND merge the PR. Ships to default branch; revert-only rollback. Needs human PR
     approval.
   - *Build/package only* — `npm run build` (+ optional NSIS package), no VCS publish. Proves it compiles;
     nothing to review remotely.

2. **Branching** — One branch with sequential commits, or worktrees for parallel feature isolation?
   - *One branch sequential* **(recommended)** — `F1 -> F6 -> F3 -> F2 -> F4 -> F5 -> F7` as ordered
     commits; the shared useCamera gate is built once and extended. Conflict-free, trivially resumable.
   - *Worktree for F5 only* — sequential gate cluster, but run the independent F5 minimap in a parallel
     worktree merged at the Phase 4 barrier. Slight wall-clock gain, small `geometry.ts` merge risk.
   - *Full worktree fan-out* — each feature in its own worktree. Max parallelism but guaranteed
     precedence-gate conflicts to hand-merge (violates X-1's single-place rule).

3. **Autonomy** — How autonomous should the run be, and what bounds the loop?
   - *Checkpoint per feature* — pause for human ack after each feature's gate passes. Safest, slowest, most
     interrupts.
   - *Auto with hard stops* **(recommended)** — run unattended through all 7; halt only on baseline-red,
     build break, an Ask-first trigger, or budget exhaustion. Set a token budget + the 3-retry /
     2-flake-rerun bounds.
   - *Auto, halt on first red* — run unattended but stop the WHOLE run at the first feature that exhausts
     retries, rather than skip-and-continue.

4. **Deps** — Pre-approve the dependency posture so the run doesn't stall on an Ask-first dep?
   - *Inter only* **(recommended)** — approve `@fontsource/inter` (the single sanctioned dep); ANY other
     dep (jsdom/RTL, tween lib) is a hard stop + handback.
   - *Inter + jsdom* — also pre-approve jsdom/RTL so component-DOM behavior can be unit-tested, reducing
     reliance on flaky e2e. Larger test-runtime change.
   - *Decide live* — approve nothing up front; the agent halts and asks the moment any dep (including Inter)
     is needed.

5. **E2E depth** — How much Electron e2e runs in the per-feature gate vs deferred to the integration
   barrier?
   - *Targeted + barrier* **(recommended)** — per feature: only its own spec + the regressions it can
     break. Full e2e suite once at Phase 6. Balances flake exposure and speed.
   - *Full suite per feature* — run the entire e2e suite after every feature. Maximum safety, much slower,
     much more flake/build cost.
   - *Barrier only* — skip e2e per feature; run the full suite once at the end. Fastest, but defers all
     DOM-level signal — risky given no jsdom unit coverage.

---

## Definition of Done

The run is **done** when all of the following hold:

- **All 7 features committed** on `feat/ui-overhaul` as ordered, build-passing per-feature commits
  (`F1 -> F6 -> F3 -> F2 -> F4 -> F5 -> F7`), each having passed its full per-feature gate, **or** any
  skipped feature is recorded with failure evidence and its dependents correctly skipped + reported.
- **Phase 6 integration barrier green:** full `npm run typecheck`, `npm run lint`, full `npm test`, and
  full `npm run test:e2e` all pass on the combined branch, with no quarantined spec left un-re-run.
- **Precedence order verified end-to-end** (X-1): `lock > shift-pan > ctrl-zoom > raise > normal`, including
  combined modifiers (Shift+Ctrl, lock-while-animating); `canvas-gates.test.ts` asserts it as a pure
  predicate.
- **Every numbered acceptance criterion satisfied** for each shipped feature (F1-1..11, F2-A1..10,
  F3 AC1..12, F4 AC1..10, F5-AC1..9, F6 AC1..15, F7-1..17), checked in the `/review` stage.
- **No boundary violated:** no `TerminalPane`/`usePty`/pty-IPC edits; no per-node or world/`color.bg` glass;
  no per-frame `setCamera` (F2 commits exactly one `setCamera` per ctrl-click); no z-index escaping the
  world container; no swallowed errors; no unsanctioned dependency added; `PersistedLayout VERSION`
  unchanged unless explicitly approved.
- **Glass + contrast proven:** `contrast.test.ts` asserts ≥ 4.5:1 from tokens; `chrome-glass` e2e confirms
  non-zero backdrop blur + a sheen distinct from `color.barFill`.
- **Phase 7 ship-prep complete:** `/review` and `/simplify` passes applied (with re-verification of any
  edits), audit-style summary regenerated.
- **Branch handed back at the chosen ship target** (recommended: an open PR to `main` with the
  acceptance-criteria checklist and gate results in the body), **stopping before merge/release**.
- **A handback report** lists: shipped features, skipped features with reasons, quarantined e2e specs to
  re-run manually, and the baseline-vs-final gate snapshot.
