---
type: reference
title: Mosaic — Backend↔UI Gap Roadmap
description: Roadmap of backend capabilities that lacked UI — the node-removal and UI-gap follow-ups.
visibility: private
up: /tasks/_index.md
created: 2026-06-25
updated: 2026-07-01
---
# Mosaic — Backend↔UI Gap Roadmap

> From the `mosaic-backend-ui-gap-audit` workflow (3 readers + synthesis): capabilities the
> backend/IPC/store/managers support but a user can't actually reach because there's no UI (or the
> UI is a dead-end). The premise was "removeNode is fully wired but there's no ✕" — find all such gaps.

## ① Backend done, just needs a button (cheap wins)
- **Node close ✕** — ✅ **DONE** (this session): a kind-agnostic ✕ on the node header dispatches
  `removeNode`; main tears down the owned resource (kill the terminal's PTY, destroy the browser view;
  the editor model is reaped). Explicit close only — reassignment never kills.
- **Remove a canvas** — ✅ **DONE** (this session): a ✕ on each AppBar canvas chip (when >1 canvas)
  dispatches `removeCanvas` — its monitors fall back to another canvas, its camera + nodes (and their
  PTYs/views) are torn down.
- **Minimap click-to-recenter** — ✅ **DONE**: `fitWorldRects` gained an `unproject` inverse and the
  map box's `onClick` solves the pan that lands the clicked world point at the screen center (lock-aware).
- **Node header identity** — header renders `n.id.slice(0,8)` (a UUID) while the kind, browser `title`,
  file `path`, `cwd` are in the store/`browser:state`. Show a glyph + real label.
- **Editor dirty dot**; **surface `ALWAYS_SHOW_LAUNCH`** as a setting.
- **Confirm-before-close** a live `claude` session / a dirty editor (pairs with the new ✕).

## ② Partial — state computed/broadcast but the UI is a dead-end
- **Browser back/forward** — ✅ **DONE**: `browser:go-back`/`-forward` verbs + buttons (disabled per the
  broadcast `canGoBack`/`canGoForward`).
- **Browser loading indicator** — ✅ **DONE**: `BrowserState.loading` is now wired to
  `did-start-loading`/`did-stop-loading` in the manager and rendered as a spinner in the nav row.

## ③ Needs backend too (real features)
- **Editor save-to-disk** — ✅ **DONE**: `files:write` (confined, size-capped) + Ctrl+S + a dirty dot
  (tracked vs Monaco's `alternativeVersionId`). Scratch/failed-load buffers can't write.
- **Browser URL/navigate** — ✅ **DONE**: `browser:navigate` (http(s)-revalidated) + an address bar in
  the nav row (bare-domain → https). NOTE: navigates the LIVE view; persisting the navigated url (vs the
  spawn url) is still open — needs a store action to update `node.url`.
- **Node resize** — every node is hard-locked to 800×480, yet rendering, persistence, and pane reflow
  already honor arbitrary sizes — only a `resizeNode` action + corner handles are missing.
- **"Open terminal here"** from the files node (`addNode` already accepts a cwd).

## Audit's top-5 next
1. ~~**Editor save**~~ — ✅ DONE (this session).
2. ~~**Browser nav chrome**~~ (URL + back/forward + reload + loading) — ✅ DONE (this session).
3. ~~**Minimap click-to-recenter**~~ — ✅ DONE (this session).
4. **Node header identity** — header still shows `n.id.slice(0,8)`; show a kind glyph + real label
   (browser `title` / file `path`). Small, touches every kind, makes a cluttered canvas legible.
5. **Node resize** — larger lift; a `resizeNode` action + corner handles turn the fixed tiles into a
   real workspace. Persist the navigated browser url here too (same `node`-mutation plumbing).
