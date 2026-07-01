---
type: reference
title: Mosaic v-next — Run Report
description: The run report for the v-next Tier-1 owned-nodes autonomous milestone.
visibility: private
up: /tasks/_index.md
created: 2026-06-25
updated: 2026-07-01
---
# Mosaic v-next — Tier-1 Owned-Nodes Run Report

> Autonomous run on `feat/vnext-tier1` (branched off `main @ 0a1a08f`). Pipeline: Phase 0 Ground →
> 1 Spec → 2 Plan → 3 Build → 4 Harden/Review/Simplify → 5 Ship gate → 6 Post-mortem. 15 commits,
> never touched `main`. Companion docs: `SPEC.md` (§ v-next), `tasks/vnext-decision.md` (architecture),
> `tasks/lessons.md` #17–#23, `tasks/plan.md`/`todo.md` (M5).

> _NOTE (added after the run): this is a point-in-time snapshot; follow-ups have since shipped on
> `feat/vnext-tier1` — node/canvas removal (595c067), minimap click-to-recenter (191a967), editor
> save-to-disk (58ef709), and browser nav chrome (a65cef7) — so several **Deferred** / **Residual
> risk** items below (notably editor save-to-disk) are now DONE. See `tasks/vnext-ui-gap-roadmap.md`
> for current status._

## What shipped

A generic typed-node model and three first-class **owned** interactive node kinds on the mixed-DPI
multi-monitor canvas; the terminal is now one `kind` among several.

- **Typed model** — `CanvasNode` is a discriminated union on `kind ∈ {terminal,browser,files,editor}`
  (`shared/canvas.ts`), threaded through the reducer/store/persistence/renderer via a `kind → body`
  registry. `ptyId` lives only on the terminal variant; the reducer/minimap stayed kind-agnostic.
- **Persistence VERSION 1→2 migration ladder** — accepts a v1 file (never wipes assignments/cameras),
  persists browser url / files cwd / editor path; auto-seeded terminals are not persisted (re-seeded).
- **Browser node** — a native `WebContentsView` overlay, interactive, popups/IME native; positioned by
  main from the pure `worldContainerTransform`, single-owner-by-centre, content-zoom `= zoom/scaleFactor`;
  survives monitor reassignment (entity-keyed lifecycle); guest session fully isolated.
- **File-browser node** — DOM file tree, stateless confined IPC (read-dir/read-file), opens a file into
  an editor node; FS access realpath-confined to the user's home.
- **Editor node** — Monaco, in-memory edit + undo, reflows on resize, hit-tests correctly under the
  canvas scale at zoom 0.5/2; the model survives a pane unmount (module-scope, reaped on removeNode).

**Gate at close:** typecheck + lint + **281 unit** + **67 e2e** + build — all green. DPI-alignment
invariant holds for every kind across the 125% seam at `zoom ∈ {0.5,1,2}`, `offset ≠ 0`.

## Key decisions + rationale

- **HYBRID render (the one real fork, resolved by a design panel + a throwaway spike).** DOM kinds
  (terminal/files/editor) ride the existing canonical CSS transform; only `browser` is a native overlay.
  Rationale: an arbitrary cross-origin site can't load into the trusted sandboxed renderer without
  breaking `contextIsolation`/`sandbox`/`nodeIntegration`, so it MUST be out-of-process; pure-(a)
  overlay-everything demotes 3 working DOM kinds to opaque gesture-swallowers for zero gain; pure-(b)
  OSR compositor can't compose popups/IME. The interface keeps the browser kind movable to a
  shared-texture compositor later without touching the canvas. (`tasks/vnext-decision.md`.)
- **Renderer is the sole transform evaluator; main is a dumb applier** — collapses the two-process
  drift hazard to one evaluation site; the overlay `setBounds` is derived from the ONE exported pure
  transform, pushed from both camera-write sites (render + rAF tween).
- **Entity-keyed, main-driven lifecycle** — create/destroy on addNode/removeNode, never on pane unmount.
- **Decided autonomously (Ask-first boundaries the prompt didn't relax):** the new IPC channels (additive,
  mirror PtyChannel) and the persisted-format bump (the accept-v1 ladder) — both logged in the decision doc.

## Dependencies added

- **`monaco-editor` (devDependencies)** — the editor node. The one expected new dep; necessity-checked
  (no zero-dep code editor). Bundled into the renderer with Vite `?worker` workers. Cost: ~28 MB renderer
  / ~13 MB ts.worker — flagged; lazy-load is a logged follow-up (C1). No other deps; IPC validation is
  zero-dep hand-written guards (a schema lib failed the necessity check).

## Verification

Per-kind adversarial red-teams (each kind) + a security audit of the FS confinement (a proven
junction-escape PoC, fixed) + a cross-cutting review gauntlet (14 agents, applied) + **in-app
verification on the 125% rig for every interactive kind**. In-app verify caught two integration bugs a
green unit gate missed (lessons #18, #20-adjacent): the `cwd:''` IPC rejection and the symlink-confinement
escape. Security invariants held throughout: contextIsolation/sandbox/nodeIntegration on the renderer,
guest no-preload + isolated partition + denied permissions + blocked downloads + http(s)-only nav, every
IPC payload validated.

## /ship verdict

**GO-WITH-CONDITIONS** (3 personas: GO-WITH-NOTES). DoD items 1–7 independently verified met; item 8
(this reconciliation + report) was the gating condition, now done. No blockers.

## Deferred (accepted, on record)

T5.8 browser gesture pass-through (next-tier #1); editor save-to-disk (no write IPC this run — read-only
by design); a global trusted-host nav pin + renderer CSP (defense-in-depth; the untrusted guest surface
is fully locked); Monaco lazy-load (C1); cross-window drag-handoff + files→editor open-handoff e2e (both
work in-app); full dual-window seam-straddle browser overlay (v1 = single-owner-by-centre); HiDPI editor
hit-test e2e variant; cross-window editor read-dedup. All in `tasks/todo.md` § v-next follow-ups.

## Residual risk

1. **Trusted-renderer navigation (defense-in-depth gap, pre-existing — not a v-next regression).** Host
   windows carry the mosaic preload but lack a `will-navigate` pin / CSP; bounded by sandbox +
   contextIsolation + nodeIntegration:false. The actual untrusted surface (the guest view) is fully
   locked. Accepted this tier; first security item next tier.
2. **Editor data-loss papercut.** Edits are in-memory; closing an editor node disposes the model with no
   save/dirty-warning. Mitigation: a "no save yet" affordance before wide use; correctness-consistent
   (no disk-write surface exists at all).
3. **Browser gesture pass-through (T5.8).** Canvas pan/zoom started over the opaque browser view doesn't
   reach the canvas. The node is interactive for in-page use (DoD #2 met); the passthrough is the #1
   next-tier item.
