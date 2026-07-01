---
type: os-agents
title: Mosaic — AGENTS
description: How agents work in Mosaic — the tool-neutral conventions for this OKF knowledge bundle.
visibility: private
up: /_index.md
created: 2026-07-01
updated: 2026-07-01
---
# AGENTS.md — Mosaic

The tool-neutral guide for any agent (Claude Code, Codex, Cursor, Gemini, …) working in this repo. **Read this first.** It defines how knowledge is structured here so the repo stays readable by agents *and* by hand. This repo is an **Open Knowledge Format (OKF) v0.1** knowledge bundle: a directory of plain markdown, one concept per file, cross-linked into a graph.

## The shape

- **One concept per `.md` file.** Each file opens with a YAML frontmatter block and an `# H1`.
- **Every node carries frontmatter** with at least a non-empty `type:` and a one-line `description:` that mirrors its H1. See [the format](#the-format) for the full set.
- **`_index.md`** is the hub note for a folder/repo — a typed concept with a `## Map` that links its children. The repo root has one; create one for any folder that grows its own children, and keep its `## Map` current.
- **`log.md`** is the chronological record — newest first, `## YYYY-MM-DD` day groups, entries led by a bold op word (**Creation** / **Update** / **Decision**).

## The format

When you create or edit a node, conform it to this — additively, never by rewriting a body to fit:

```yaml
---
type: project                # required, non-empty (project/idea/topic/person/index/reference/…)
title: Human Title
description: One line mirroring the H1.
visibility: private          # this repo's default tier; use `private` for sensitive nodes
resource: <git-remote-url>   # code projects only
up: /_index.md               # bundle-root path to the parent (omit on root nodes)
created: YYYY-MM-DD
updated: YYYY-MM-DD
---
```

- **Links are bundle-root-absolute, `%20`-encoded markdown links — never `[[wikilinks]]`.** Write `[Title](/path%20with%20spaces.md)` and `up: /folder/_index.md`. A path resolves for every agent and on GitHub; a wikilink only resolves in Obsidian. The bundle root is **this repo's root** (a leading `/` resolves from here).
- **`# Citations`** at the bottom of any node that makes external claims — a numbered list of sources.
- **`okf_version: "0.1"`** lives only in the root `_index.md`. Never add it per node.

## Rules for working here

- **Grow nodes in place.** When new information relates to an existing node, update its body and append to its history — don't spawn a near-duplicate.
- **Link, don't dump.** Connect a new node to its parent (`up:`) and to clearly-related nodes. When a link target is uncertain, leave a note rather than guess a path.
- **Plain markdown is the source of truth.** It must stay usable with no agent running — any editor, `cat`, GitHub. Don't bend the format to suit one editor.
- **Never commit secrets.** Keep credentials out of tracked files; reference them by name.

## Repo-specific rules

<!-- Add anything specific to Mosaic here. The rules above are the shared baseline. -->
- **This is a code repo, not only docs.** The knowledge bundle (this format) documents an Electron app whose source lives in `src/` — `src/main` (Electron main), `src/preload`, `src/renderer` (React), and `src/shared` (**pure, Electron-free** geometry / canvas model / IPC types, exhaustively unit-tested). `src/`, `tests/`, and build output (`out/`) are code payload — the OKF format applies to the docs, not the source.
- **Authoritative docs.** [SPEC.md](/SPEC.md) is the as-built product spec (the source of truth for the multi-monitor engine, the owned-node model, and persistence). [tasks/lessons.md](/tasks/lessons.md) is the numbered gotchas log — **read it before touching the coordinate transform, the native browser overlay, or IPC validation.** [tasks/vnext-ui-gap-roadmap.md](/tasks/vnext-ui-gap-roadmap.md) tracks the open follow-ups.
- **The one canonical transform** is `worldContainerTransform` (`src/shared/geometry.ts`): `css = ((world − pan)·zoom − physicalOffset) / scaleFactor`. Never re-derive screen coordinates with a parallel formula (lessons #1/#2).
- **Verify before claiming green.** `npm run typecheck`, `npm test` (Vitest units), and `npm run test:e2e` (Playwright-electron). Commit on green only.
