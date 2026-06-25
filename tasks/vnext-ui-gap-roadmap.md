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
- **Minimap click-to-recenter** — `setCamera`, the projection + its inverse, and an opted-in pointer
  surface ALL exist; it's a missing `onClick` (`Minimap.tsx`). Cheapest high-value win remaining.
- **Node header identity** — header renders `n.id.slice(0,8)` (a UUID) while the kind, browser `title`,
  file `path`, `cwd` are in the store/`browser:state`. Show a glyph + real label.
- **Editor dirty dot**; **surface `ALWAYS_SHOW_LAUNCH`** as a setting.
- **Confirm-before-close** a live `claude` session / a dirty editor (pairs with the new ✕).

## ② Partial — state computed/broadcast but the UI is a dead-end
- **Browser back/forward** — `canGoBack`/`canGoForward` are broadcast every navigation and discarded;
  buttons are easy but also need a `goBack`/`goForward` IPC verb.
- **Browser loading indicator** — `BrowserState.loading` is broadcast but hardcoded `false`; wire
  `did-start-loading`→true / `did-stop-loading`→false in the manager, then render it.

## ③ Needs backend too (real features)
- **Editor save-to-disk** — Monaco edits in-memory with full undo, but `FilesChannel` is read-only.
  Add `files:write` (confined) + Ctrl+S. *The editor is currently non-functional as an editor.*
- **Browser URL/navigate** — frozen on `https://example.com` (no address bar, no `Navigate` channel).
- **Node resize** — every node is hard-locked to 800×480, yet rendering, persistence, and pane reflow
  already honor arbitrary sizes — only a `resizeNode` action + corner handles are missing.
- **"Open terminal here"** from the files node (`addNode` already accepts a cwd).

## Audit's top-5 next
1. **Editor save** (`files:write` + Ctrl+S) — the headline feature is a black hole without it.
2. **Browser nav chrome** (URL + back/forward + reload + loading) as one row — half the data is already broadcast.
3. **Minimap click-to-recenter** — a missing `onClick`; big nav-ergonomics payoff for ~zero cost.
4. **Node header identity** — small, touches every kind, makes a cluttered canvas legible.
5. **Node resize** — larger lift; turns fixed tiles into a real workspace.
