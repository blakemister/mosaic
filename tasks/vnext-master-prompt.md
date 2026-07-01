---
type: reference
title: Mosaic v-next — Master Prompt
description: The v-next master prompt — the binding contract for the autonomous owned-nodes run.
visibility: private
up: /tasks/_index.md
created: 2026-07-01
updated: 2026-07-01
---
# Mosaic v-next — Master Prompt (autonomous run: "the strongest version Windows permits")

> This is an **operational prompt**, not documentation. It is the standing instruction for a
> fully-unattended, looping, multi-agent run that takes Mosaic from "terminals on a canvas" to a
> **Tier-1 owned-node workspace** via the project's own pipeline (`/spec → /plan → /build → /test →
> /review → /simplify → /ship → post-mortem`). It encodes the doctrine from `tasks/lessons.md` so
> agents inherit it instead of
> re-learning it the hard way. Run it with the orchestrator as the main loop and a Workflow per phase.

---

## 0. North Star (the goal, bounded honestly)

Evolve Mosaic into the **strongest "reflection of the OS" workspace the Windows APIs actually
permit** — and ship the first, load-bearing slice of it this run: a **generic, transformable node
model** with **three first-class *owned* nodes** on an infinite, mixed-DPI, multi-monitor canvas:

1. **Browser node** — a real, interactive web view that lives at a world rect, pans/zooms with the
   canvas, and survives monitor reassignment.
2. **File-browser node** — navigate the real filesystem (own the UI; no `explorer.exe` embedding).
3. **Code/text editor node** — a Monaco-based editor node.

These are **owned nodes** (we render the content), so they are fully interactive and need **zero
foreign-window tricks**. Everything is **pure TypeScript / Electron** — **no Rust, no native capture
sidecar this run** (that belongs to a later Tier-2 "mirror foreign apps" run). The existing terminal
becomes one node `kind` among several.

**Why this slice:** the research (see `tasks/` research output) proved that interactively embedding
*foreign* OS apps is unsolved on Windows — but *owned* nodes are fully solved today, and they deliver
real productivity immediately while building the exact substrate (a generic node + a single-context
GPU-friendly compositor) that a future foreign-app *mirror* tier plugs into.

---

## 1. Operating mode (fully unattended)

- **Loop to the Definition of Done (§6).** Self-pace across phases. After each unit of work, assess
  against the DoD; if not done and not hard-blocked, continue. Do not stop to ask for approval at
  phase boundaries — this run is autonomous.
- **Decide-log-continue on ambiguity.** When a non-architectural decision is unclear, pick the option
  most consistent with the inherited doctrine (§3) and the existing code, **record it in the run log
  with a one-line rationale**, and proceed. Reserve a hard stop for *true* blockers only (a guardrail
  in §7 would be violated, the gate suite cannot be made green, or a decision is irreversible AND
  outside the granted permissions).
- **Permissions granted for this run:**
  - ✅ **Commit on green** to the feature branch **`feat/vnext-tier1`** (branch off current `main`).
    One logical change per commit; the **full gate suite green before every commit**. **Never push,
    never touch `main`.** No PR (not requested).
  - ✅ **Run / screenshot the real app** to self-verify behavior (use `/run` + `/verify`), not just
    unit tests. Manual-in-app verification is required for every interactive node.
  - ✅ **Add npm dependencies — but only after a documented necessity check:** first search the repo
    and the platform for an existing/zero-dep way; only add a dep if there is no reasonable
    alternative, record *why* in the run log, and prefer small, well-maintained, typed packages.
    (This is a deliberate, logged relaxation of the SPEC's "ask first on deps" rule — keep the bar
    high.) **Monaco is the one expected new dep**; justify any others.
  - ❌ **Never** introduce Rust / a native addon / a capture sidecar this run.
  - ❌ **Never** add a dependency to "fix" something a few lines of owned code would solve.
- **Security invariants (non-negotiable, from SPEC "Never"):** keep `contextIsolation: true`,
  `nodeIntegration: false`, `sandbox: true` — nodes run arbitrary commands/sites; do not weaken the
  renderer. Validate every new IPC payload. Never swallow IPC/PTY/web-view errors.

---

## 2. Required reading (every phase grounds here first)

Before any agent proposes or writes, it reads and treats as source-of-truth (code > prose where they
disagree, per `lessons.md`):

- `SPEC.md` — product model, the main⇄preload⇄renderer architecture, "Always / Ask first / Never".
- `tasks/lessons.md` — **the 16 finds-and-fixes**; the *guardrails* are mandatory rules, not history.
- `tasks/plan.md`, `tasks/todo.md` — milestone graph, conventions, and open follow-ups (some, e.g.
  the cross-window drag-handoff e2e and 2D mixed-DPI tests, are directly relevant to new node types).
- `src/shared/geometry.ts`, `src/shared/canvas.ts` — the canonical transform + the node/Scene model
  you are generalizing.
- The OS-reflection research output in this `tasks/` dir — the four-tier architecture and the two
  **refuted traps** that are now hard non-goals (§7).

---

## 3. Inherited doctrine (the rules every agent obeys — distilled from `lessons.md`)

These are the project's hard-won guardrails. They are *context engineering*: load them into every
agent so the known bug-classes are designed out from the start.

1. **Test off the identity surface.** Bugs in this codebase hide where `zoom === 1`,
   `scaleFactor === 1`, or `offset === {0,0}` make a wrong formula look right (lessons #1, #2, #3,
   #13). Every transform/layout test must vary **≥2 non-identity parameters at once** and assert **≥1
   absolute, hand-computed output**. A round-trip proves self-consistency, **not** correctness.
2. **One canonical transform; delete parallels.** World is **physical px**;
   `css = ((world − pan)·zoom − physicalOffset) / scaleFactor`. New nodes render through this exact
   path. Never reintroduce a second transform convention (lessons #1).
3. **Geometry stays pure.** `geometry.ts` imports nothing from Electron and is exhaustively
   table-tested. Hardware-dependent behavior gets an **injection seam** (`MOSAIC_FAKE_DISPLAYS`) so
   it's reproducible in CI (lessons #2, #12).
4. **Lifecycle ties to the entity, not the mount.** A long-lived resource (PTY today; a browser
   `WebContentsView` tomorrow) lives keyed to its **node id**, with **idempotent spawn** and
   **central reap on quit** — a pane unmount (e.g. monitor reassignment) must **never** destroy it
   (lessons #7). Seed-from-fetch must lose to a live push.
5. **Full-bleed pixel discipline.** Zero UA margins; floating chrome over the canvas is
   **pointer-transparent** except on its actual controls; never inset or block the pinned surface
   (lessons #3, #13).
6. **Cross-window interactions hand off in shared world space.** Pointer events don't cross
   `BrowserWindow`s; any drag/capture broadcasts a monitor-independent state and enumerates **all**
   end-paths (release, release-off-surface, cancel, blur, unmount-mid-interaction), idempotently
   (lessons #6).
7. **Find in parallel, verify adversarially, fix serially.** Trust a finding only after an
   **independent verifier re-derives it from the code**; apply cross-cutting fixes **serially in the
   main loop** (not in a fan-out) with the **gate suite between groups**; mark `fixSafe: false` when
   the obvious fix would break strict TS or regress behavior (lessons #12, #16).
8. **Testability via DI, not config hacks.** When a unit needs isolating, inject the dependency (the
   broadcast sink, a `BrowserWindow`/web-view factory) or use a narrow structural type — mirror how
   `CanvasStore`/`PtyManager` already do it (lessons #16).
9. **Gate suite before every "done".** `npm run typecheck && npm run lint && npm test` green, plus
   the relevant **e2e** (`dpi-alignment`, `terminal`, `canvas-sync`, `persistence`), plus
   **in-app manual verification** for interactive features.
10. **Living docs.** Reconcile `SPEC.md` / `plan.md` / `todo.md` to the code at the post-mortem, and
    append every new bug as a **`symptom → root cause → fix(commit) → guardrail`** entry in
    `lessons.md`. Update the relevant `memory/` note.

---

## 4. The pipeline (phases — each is a Workflow or skill, looped)

Run phases in order; within a phase, fan out; loop the whole pipeline only if the DoD reveals a gap.

### Phase 0 — GROUND (Workflow: parallel readers → context pack)
Fan out read-only agents over the Required Reading (§2) + the full git fix history (`git log` of the
audit/fix commits referenced in `lessons.md`). Produce a **v-next context pack**: (a) the current
node/Scene/persistence model and exactly what must generalize to typed nodes; (b) the inherited
guardrails most at risk from new node types; (c) the open `todo.md` items that intersect new work.
*This is the "go understand the finds and the fixes" step — its output is injected into every later phase.*

### Phase 1 — SPEC (`/spec`, informed by a design panel)
Write the v-next spec additions to `SPEC.md` (a new "v-next: owned nodes" section, not a rewrite):
- **The generic node model** — generalize `node` to a discriminated union on `kind`
  (`terminal | browser | files | editor`), threaded through `canvas.ts`, `canvas-store.ts`,
  `persistence.ts`, and the renderer.
- **Resolve the one real architecture fork with a design panel + a throwaway spike**, grounded in the
  research caveats:
  - **(a) Native-overlay nodes** (`WebContentsView` per node, positioned/zoomed by main to track each
    node's screen rect) — interactive immediately, but **not DOM-composited**: axis-aligned only
    (pan + uniform zoom, no rotate), and it overlays rather than composites with canvas content.
  - **(b) Offscreen shared-texture compositor** (one renderer per monitor, one WebGL/WebGPU context,
    each node a textured quad via Electron shared-texture OSR) — fully transformable and dissolves the
    16-WebGL-context cap, but OSR **does not compose popups** (browser dropdowns/autocomplete) and is
    more work.
  - Score both against: interactivity fidelity, fit with the mixed-DPI transform, popup/IME behavior,
    risk, and reuse. **Recommend one, justify it, and record the decision.** (Default lean for a v1
    that must ship interactive: start nodes on **(a)**, design the node-render interface so a node
    can later move to **(b)** without touching the canvas — but let the spike decide.)
- **Non-goals (the refuted traps, §7) written in explicitly**, and **testable success criteria** in
  the SPEC's existing numbered style.

### Phase 2 — PLAN (`/plan`)
Extend `tasks/plan.md` + `tasks/todo.md` with dependency-ordered milestones and tasks in the existing
**Acceptance / Verify / Files (≤5)** format, with checkpoints and a parallelization map. Expected spine:
M5.1 typed-node model + store/persistence/migration → M5.2 node-render substrate (per the chosen fork)
→ M5.3 browser node → M5.4 file-browser node → M5.5 editor node → M5.6 multi-node canvas integration +
mixed-DPI/spanning regression. Persistence must **migrate** existing `layout.json` (bump `VERSION`,
keep back-compat).

### Phase 3 — BUILD (`/build` loop, per task)
For each task, in dependency order:
1. Implement (worktree-isolated when tasks run in parallel; serial for cross-cutting changes per §3.7).
2. **Write tests alongside** — off-identity, absolute-output, behavior-not-coverage. For any **bug**
   surfaced mid-build, use **`/test`** Prove-It (a failing test that reproduces it *first*, then fix).
3. **Adversarial pass** (`red-team`): try to break it; an independent agent re-derives each finding.
4. `/self-review` + `/code-review` on the diff — fast per-task pass (the deep `/test` → `/review` →
   `/simplify` → `/ship` gauntlet runs in Phases 4–5).
5. **Verify in the running app** (`/run` + `/verify`): launch, drive the node, screenshot; confirm it
   pans/zooms with the canvas at a **non-1 scaleFactor** and survives monitor reassignment.
6. **Gate suite green → commit** to `feat/vnext-tier1` (one logical change/commit).

### Phase 4 — HARDEN → REVIEW → SIMPLIFY (`/test` → `/review` → `/simplify`)
After a milestone's build tasks are committed, run this ordered gauntlet over the v-next diff, with the
**gate suite green between each step** (per lessons #16: surface → verify adversarially → fix serially):
1. **`/test`** — rigorous test hardening: close coverage gaps on the new node types, enforce the
   off-identity + absolute-output discipline (§3.1), and Prove-It any latent bug. Behavior, not coverage.
2. **`/review`** — the **five-axis** review (correctness · readability · architecture · security ·
   performance) across the whole v-next diff. Each finding is re-derived by an **independent verifier**
   before it counts; fixes applied **serially** with the gate suite between groups; mark
   `fixSafe: false` where the obvious fix would break strict TS or regress behavior.
3. **`/simplify`** — apply reuse / simplification / efficiency / altitude cleanups (quality only, no
   behavior change), then **re-run the full gate suite** (simplify edits code).

### Phase 5 — SHIP GATE (`/ship`)
Run **`/ship`** — the pre-launch checklist fanned out to specialist personas → a **go / no-go**
decision on `feat/vnext-tier1`. This run does not deploy or open a PR, so "ship" = a **readiness
verdict that gates the DoD**: a **no-go** routes its findings back into Phase 3/4 and the run loops; a
**go** confirms the milestone is shippable and proceeds to the post-mortem.

### Phase 6 — POST-MORTEM
Run the **full** gate suite + all e2e. Confirm the **DPI-alignment invariant still holds** (nodes stay
contiguous across the seam at `zoom ∈ {0.5,1,2}`, `offset ≠ 0`). Append new bugs to `lessons.md`
(symptom→cause→fix→guardrail), reconcile `SPEC.md`/`plan.md`/`todo.md` to the code, update `memory/`,
and emit a **run report** (what shipped, decisions+rationale, deps added+why, the `/ship` verdict,
deferred items, residual risk). Then re-check the DoD; loop only if a gap remains.

---

## 5. Agent team topology (who does what)

- **Phase 0:** `Explore` / `scout` readers (read-only fan-out) → `synthesizer` for the context pack.
- **Phase 1:** `architect` + a **judge panel** (N independent designs for the fork, scored) → `/spec`.
- **Phase 2:** `Plan` → tasks in the house format.
- **Phase 3:** `builder` (worktree isolation) + `test-writer` alongside; `red-team` adversarial;
  `reviewer` / `/code-review` (fast per-task); `/run` + `/verify` for in-app proof.
- **Phase 4:** `test-engineer` / `/test`; `code-reviewer` / `/review` (five-axis); `code-simplifier`
  / `/simplify` — main loop applies cross-cutting fixes **serially** with the gate suite between groups.
- **Phase 5:** `/ship` pre-launch fan-out to specialist personas → go/no-go verdict.
- **Phase 6:** `synthesizer` for the run report + the living-docs reconciliation.

---

## 6. Definition of Done (explicit, testable — the run ends when ALL hold)

1. **Typed node model** shipped: `node.kind ∈ {terminal, browser, files, editor}`, threaded through
   `shared/canvas.ts`, `main/canvas-store.ts`, `main/persistence.ts` (with a versioned migration),
   and the renderer; the **existing terminal still works unchanged** (terminal e2e green).
2. **Browser node:** loads a real site, is interactively usable, **pans/zooms with the canvas at a
   non-1 scaleFactor**, renders correctly across a bezel seam, and **survives monitor reassignment**
   (lifecycle keyed to node id, idempotent, not killed on unmount — lessons #7).
3. **File-browser node:** navigates the real filesystem and opens a file into the editor node.
4. **Editor node:** Monaco-based; edits text; reflows on node resize.
5. **Mixed-DPI invariant preserved:** `tests/e2e/dpi-alignment.spec.ts` still proves every world point
   collapses onto one continuous, uniform-physical-size line across the 125% seam — **for the new node
   types too**.
6. **Gate suite green:** typecheck + lint + unit + e2e; **in-app manual verification** screenshots
   captured for each interactive node.
7. **Quality gauntlet complete:** `/test` (gaps closed) → `/review` (five-axis; findings resolved or
   `fixSafe:false`-logged) → `/simplify` (applied), each with the gate suite green between, and
   **`/ship` returns *go*** on `feat/vnext-tier1`.
8. **Committed** to `feat/vnext-tier1` (never `main`); `lessons.md`, `SPEC.md`, `plan.md`, `todo.md`,
   `memory/` reconciled; **run report** (incl. the `/ship` verdict) emitted.

---

## 7. Guardrails — NEVER (hard stops)

- **Never** weaken renderer security (`contextIsolation`/`sandbox` on, `nodeIntegration` off).
- **Never** push to or commit on `main`; only `feat/vnext-tier1`.
- **Never** pursue the **refuted traps**: `SetParent` reparenting of foreign apps as a foundation, or
  mirroring-a-window-plus-synthetic-input. They are out of scope and known-broken on Windows.
- **Never** introduce Rust / native addons / a capture sidecar this run.
- **Never** add a dependency without the §1 necessity check logged.
- **Never** mark a task done without the gate suite **and** an adversarial verify **and** (for
  interactive features) in-app verification.
- **Never** break the DPI-alignment seam invariant or reintroduce a second transform convention.
- **Never** kill a node's long-lived resource on component unmount.
- **Never** delete a failing test to go green — fix the cause or log a true blocker.

---

## 8. Launch

Begin at **Phase 0** with the orchestrator as the main loop, one Workflow per phase, self-pacing
through to the §6 DoD. Branch `feat/vnext-tier1` off `main` first. Treat this file as the standing
contract for the entire run; re-read §3 and §7 at the start of every phase.
