---
type: index
title: Mosaic
description: A multi-monitor infinite-canvas workspace for Claude Code (Electron), with typed owned nodes — terminal, browser, files, editor.
okf_version: "0.1"
resource: https://github.com/blakemister/mosaic.git
visibility: private
created: 2026-07-01
updated: 2026-07-01
---
# Mosaic

> A multi-monitor infinite-canvas workspace for Claude Code (Electron), with typed owned nodes — terminal, browser, files, editor.

This repo is an **OKF v0.1** knowledge bundle. Conventions for agents and humans live in [AGENTS.md](/AGENTS.md). This file is the root hub — the entry point to the graph. (The working directory is `Terminal infinite canvas`; the product/package is **Mosaic**.)

## Map

**Children:**

- [Product Spec](/SPEC.md) — the as-built multi-monitor engine, owned-node model, and persistence (authoritative).
- [UI Overhaul — Spec](/SPEC-ui-overhaul.md) · [Execution Plan](/PLAN-ui-overhaul.md) — the shipped liquid-glass + canvas-interaction overhaul (PR #1).
- [Tasks & History](/tasks/_index.md) — the implementation plan, task list, gotchas log, and the v-next owned-nodes records.
- [Log](/log.md) — the chronological record of structural changes and decisions.

The application source (`src/main`, `src/preload`, `src/renderer`, `src/shared`) and tests (`tests/`) are code payload, not knowledge nodes — see [AGENTS.md](/AGENTS.md) § Repo-specific rules.

## Now

On `feat/vnext-tier1`: the v-next Tier-1 owned nodes shipped (browser / files / editor on the mixed-DPI canvas), plus node + canvas removal and the three UI-gap closures — minimap click-to-recenter, editor Ctrl+S save-to-disk, and the browser nav chrome. Open next: node resize, node-header identity, and browser gesture pass-through — see [the roadmap](/tasks/vnext-ui-gap-roadmap.md).
