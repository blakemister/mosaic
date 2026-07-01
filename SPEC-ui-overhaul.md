---
type: reference
title: Mosaic UI Overhaul — Spec
description: Design spec for the Mosaic UI overhaul — liquid-glass chrome and six canvas interactions (shipped in PR #1).
visibility: private
up: /_index.md
created: 2026-06-22
updated: 2026-07-01
---
# Spec: Mosaic UI Overhaul — Liquid Glass + Canvas Interactions

> SHIPPED in PR #1 (merge 1687de4, branch feat/ui-overhaul). This is the original design spec,
> retained as a historical record; the wording below predates implementation.
>
> STATUS: v1.0 — all open questions resolved; ready for planning. Companion to SPEC.md (the
> as-built product spec), which remains authoritative for the multi-monitor engine, PTY lifecycle,
> and persistence this overhaul builds on.

It is grounded directly in the real source files (paths + line numbers cited throughout). The
product-foundation spec (multi-monitor engine, PTY lifecycle, persistence) is summarized under
"Inherited foundation" and remains the authority for anything this overhaul does not touch.

---

## Objective

Make Mosaic — the multi-monitor infinite-canvas host for live `claude` terminal sessions — feel
like a premium, legible, navigable instrument. Six independent-but-coordinated work-streams take
the existing engine (one frameless `BrowserWindow` per monitor, a shared per-canvas `Camera`,
physical-pixel world coordinates, cross-window drag hand-off) and overhaul the *surface*: glassier
chrome, a more readable typeface, richer pointer interactions over terminals, an at-a-glance
overview map, and a "lock the view" escape hatch — **without** regressing cross-DPI seam
alignment, the click-through canvas contract, terminal performance, or the single-source-of-truth
state model.

**Umbrella user story:** *As Blake, running many `claude` sessions on a dark multi-monitor canvas,
I want chrome that reads as premium frosted glass with crisp labels, the ability to fly to / pan
over / raise / map / lock my terminals directly — so the workspace feels modern and I can navigate
it without fighting the controls.*

**Work-streams (the six features):**

1. **Liquid Glass components + readable font** — frosted, specular-edged shell chrome (`AppBar`,
   `TitleBar`, picker chips, monitor pips) + a single `font.sans` swap to Inter.
2. **Ctrl+click → animated focal zoom** — Ctrl+click a terminal to smoothly fly the camera so it
   fits/centers the viewport.
3. **Shift+drag pans over anything** — hold Shift to pan the canvas even when the cursor is over a
   terminal/object.
4. **Click-to-raise** — clicking an overlapping terminal raises it to the front of the node order.
5. **Bottom-corner minimap** — a persistent overview: infinite canvas + faint display bounds +
   terminal markers + live viewport rectangle.
6. **View-lock toggle** — a "default desktop" switch that freezes pan/zoom/spawn/drag while keeping
   terminals typeable.
7. **Double-click "Add to canvas" menu** — deliberate, discoverable node spawning.

These six share ONE pointer-precedence policy and a small set of cross-cutting invariants — see
**Cross-Cutting Concerns**.

### Inherited foundation (unchanged by this overhaul)

- **World = PHYSICAL pixels; render `÷ scaleFactor`.** A child at world `W` lands at this window's
  CSS px `((W − pan)·zoom − physicalOffset) / scaleFactor`. `physicalOffset` is subtracted **after**
  zoom (never multiplied by it). `worldContainerTransform` + `screenToWorldPoint` inverse live in
  `src/shared/geometry.ts` and are the single canonical transform.
- **Source of truth** is `CanvasStore` in main (`src/main/canvas-store.ts`), broadcasting the full
  `Scene` snapshot on every change; mutated only via `applyCanvasAction` (`src/shared/canvas.ts`);
  mirrored to each renderer over IPC into a Zustand store (`src/renderer/store.ts`).
- **One window per monitor**, each mirrors the `Scene` for its `displayId`; nodes are a flat
  `Record<NodeId, CanvasNode>` with NO z-index (paint order == insertion order).
- View-chrome flags (`entered`, `drag`) live on `Scene` and are set via dedicated store setters +
  IPC channels — NOT via `applyCanvasAction`. The view-lock feature follows that precedent exactly.

---

## Tech Stack

- **Shell:** Electron 42 (`^42.4.1`). One frameless `BrowserWindow` per monitor; main process owns
  OS/display/PTY integration.
- **Language:** TypeScript 6 (`^6.0.3`), strict.
- **Renderer UI:** React 19.2.7.
- **Renderer state:** Zustand 5 — a thin store (`src/renderer/store.ts`) mirroring the main-process
  `Scene` over IPC.
- **Build/dev:** electron-vite (`renderer.root: 'src/renderer'`). **Packaging:** electron-builder.
- **Terminal:** `@xterm/xterm` (+ `fit`/`webgl` addons) in the renderer; `node-pty` (ConPTY) in
  main.
- **Geometry engine:** pure, dependency-free TypeScript in `src/shared/geometry.ts` — heavily
  unit-tested.
- **Fonts:** Inter, vendored offline via `@fontsource/inter` (the one approved new dependency).
- **No animation/tween library exists** — features that animate hand-roll a `requestAnimationFrame`
  loop. **No central keybinding registry** — input is ad hoc in `useCamera.ts` / `CanvasView.tsx`.

---

## Commands

```
Install:    npm install
Dev:        npm run dev          # electron-vite dev, HMR
Typecheck:  npm run typecheck    # tsc --noEmit ×2: tsconfig.node.json (main+preload) + tsconfig.web.json (renderer)
Lint:       npm run lint         # eslint . --ext .ts,.tsx
Test:       npm test             # vitest run (unit suites)
Test watch: npm run test:watch
E2E:        npm run test:e2e     # electron-vite build && playwright test
Build:      npm run build        # electron-vite build
Package:    npm run package      # electron-vite build && electron-builder → Windows installer
```

---

## Project Structure

`(NEW)` flags files this overhaul adds.

```
src/
  main/
    canvas-store.ts        → source of truth: canvas + displays + bezel + entered + drag + locked; broadcasts Scene
    ipc.ts                 → typed IPC handlers (pty, canvas)
    persistence.ts         → atomic fingerprint-keyed layout.json read/write
    index.ts               → app bootstrap (seed nodes, restore/persist layout, lifecycle)
  preload/
    api.ts                 → createMosaicApi(transport) (pure, unit-tested) → window.mosaic
  renderer/
    main.tsx               → per-window entry; launch-screen ↔ workspace phase switch; overlay siblings
    canvas/
      CanvasView.tsx       → world container, double-click-spawn, node render, drag hand-off
      useCamera.ts         → pan/zoom pointer + wheel handlers (the input choke point)
      useCameraAnimation.ts→ (NEW, Feature 2) hand-rolled rAF camera tween
      Minimap.tsx          → (NEW, Feature 5) bottom-corner overview overlay
      AddMenu.tsx          → (NEW, Feature 7) screen-space double-click "Add to canvas" picker
    terminal/TerminalPane.tsx, usePty.ts → xterm pane + PTY wiring  (DO NOT modify for this overhaul)
    launch/LaunchScreen.tsx
    shell/TitleBar.tsx, shell/AppBar.tsx → native chrome: wordmark, monitor strip, canvas picker, lock toggle
    styles/
      theme.ts             → single source of truth for design tokens (palette, fonts, channel hues)
      glass.ts             → (NEW, Feature 1) pure glassPanel() helper + GLASS_CSS block
  shared/
    geometry.ts            → PURE world↔screen (physical-px); fitNodeCamera + fitWorldRects + clampMenuAnchor (NEW, Feature 7) added here
    canvas.ts              → CanvasState reducer, Scene, DragState, viewForDisplay; raiseNode + locked added here
    types.ts               → Display, IPC channels + payloads, MosaicApi contract; SetLocked added here
tests/
  unit/                    → vitest (pure modules): geometry (clampMenuAnchor added, Feature 7), canvas-reducer,
                             canvas-view, canvas-store, preload-api, theme (NEW), glass (NEW), contrast (NEW),
                             minimap (NEW), use-camera (NEW), canvas-gates (NEW), …
  e2e/                     → playwright-electron: terminal, canvas-sync, dpi-alignment, ctrl-zoom (NEW),
                             raise (NEW), minimap (NEW), view-lock (NEW), chrome-glass (NEW), add-menu (NEW, Feature 7)
```

---

## Code Style

Strict TS: `const` + arrow fns, `type` over `interface` (unless declaration merging is needed),
nullish coalescing / optional chaining, fail fast (never swallow errors). **No CSS files, no
Tailwind, no styled-components** — styling is inline `CSSProperties` objects plus per-component
`<style>` template-literal blocks. **All design tokens live in `src/renderer/styles/theme.ts`** —
components read tokens, never hardcode palette/font/alpha values. Pure modules (`geometry.ts`,
`canvas.ts`, `theme.ts`, the new `glass.ts`) stay Electron-free so they can be exhaustively
unit-tested.

```ts
// src/renderer/styles/theme.ts — tokens are the single source of truth; components consume them.
import type { CSSProperties } from 'react';

export const color = {
  bg: '#0b0d12',                          // canvas void / app background
  barFill: 'rgba(15, 18, 26, 0.72)',      // the bar's frosted fill (translucent panel over the canvas)
  text: '#e6e9ef',
  textDim: 'rgba(230, 233, 239, 0.55)',   // ~5.3:1 over barFill — re-validate against new glass alpha
  accent: '#3b82f6',
} as const;

// A wide-tracked uppercase mono micro-label — applied inline, never via a CSS class.
export const microLabel: CSSProperties = {
  fontFamily: font.mono, fontSize: 9, fontWeight: 600,
  letterSpacing: '0.22em', textTransform: 'uppercase',
};
```

---

## Testing Strategy

- **Unit (Vitest) — primary, on pure modules** (`tests/unit/*.test.ts`). The hardest correctness
  lives in `shared/geometry.ts`: table-driven tests over mock arrangements × camera zoom, asserting
  **absolute** results (a round-trip is NOT sufficient — a wrong-but-invertible map passes its own
  inverse; lessons #1). New pure helpers (`fitNodeCamera`, `fitWorldRects`, `raiseNode`, the glass/
  contrast helpers, the gate predicates) get the same treatment: assert an absolute result with ≥2
  non-identity params, parameterized over `scaleFactor ∈ {1, 1.25}` and a non-zero `physicalOffset`.
- **No jsdom/RTL component-render harness exists today** (unit tests target pure modules). DOM-level
  assertions (computed styles, `pointer-events`, event ordering, xterm survival) are therefore done
  in Playwright e2e, not Vitest. Adding jsdom/RTL is an **Ask-first** decision.
- **E2E (Playwright + Electron)** (`tests/e2e/*.spec.ts`): launch via `_electron`, enter the
  workspace, read state via the existing `window.__canvasState()` / `window.__diag` seams and the
  `MOSAIC_FAKE_DISPLAYS` multi-window injection rig. New specs: `ctrl-zoom`, `raise`, `minimap`,
  `view-lock`, `chrome-glass`; existing `canvas-sync` / `dpi-alignment` / `terminal` extended.
- Tests validate behavior, not coverage padding. No trivial getter tests.

---

## Global Boundaries

**Always**
- Keep `theme.ts` the single source of truth — new tokens (glass alpha/blur/specular, font swap)
  live there; components read tokens, never hardcode.
- Mutate the canvas document only via `applyCanvasAction` (`shared/canvas.ts`); view-chrome flags
  (`entered`, `drag`, new `locked`) via dedicated store setters + IPC, never via `applyCanvasAction`.
- Keep new geometry/projection math **pure and Electron-free** in `shared/geometry.ts` /
  `shared/canvas.ts`, unit-tested with absolute assertions.
- Preserve the click-through canvas contract: overlay container fills are `pointerEvents:'none'`;
  only control clusters opt back in (`pointerEvents:'auto'`).
- Honor `prefers-reduced-motion` for every new animation/transition.
- Enforce the shared pointer-precedence policy in ONE place (see Cross-Cutting): `lock > shift-pan >
  ctrl-zoom > raise > normal-interact`.
- Run typecheck + lint + unit + the relevant e2e before commit.

**Ask-first**
- Adding ANY dependency beyond the approved `@fontsource/inter` (e.g. `liquid-glass-react`,
  jsdom/RTL, any tween lib).
- Changing the IPC contract shape, the `CanvasAction` union, or `Camera`/`CanvasNode`/`Scene` field
  set beyond what a feature explicitly specs.
- Bumping the persisted-layout `VERSION` (e.g. to persist `locked` or minimap state).
- Any change touching `color.bg` or the `main.tsx` root background (could tint canvas/terminals).
- Introducing a central keybinding registry, or a cross-window "focused node" concept.

**Never**
- Apply glass / `backdrop-filter` / SVG filters to `TerminalPane`, `CanvasView` world rendering, or
  any per-node element (compositor cost scales with on-screen terminals).
- Modify `TerminalPane.tsx`, `usePty.ts`, pty IPC, or xterm wiring (terminals must stay fully
  interactive and never remount/lose scrollback). Touch them only if a capture-phase interceptor in
  `CanvasView`/`useCamera` provably cannot do the job — and only after approval.
- Dispatch `setCamera` per animation frame (it fans a full `Scene` to N windows).
- Introduce a CSS `z-index` on nodes that could escape the world container and cover the `AppBar`.
- `stopPropagation` in a way that breaks the pan gate (`useCamera.ts:37`) or the cross-window
  node-drag hand-off.
- Load fonts over the network (offline-only; sandboxed renderer with `contextIsolation` on).
- Enable `nodeIntegration` / disable `contextIsolation`; swallow PTY/IPC errors; remove a failing
  test without approval.

---

## Feature 1: Liquid Glass components + readable font

> Work-stream scope: the small shell chrome only — `AppBar`, `TitleBar`, the canvas-picker chips, and the monitor pips — plus a single typeface swap in `theme.ts`. It does NOT touch `TerminalPane`, `CanvasView` world rendering, or per-node visuals. `LaunchScreen` is full-screen, not "chrome," so it is OUT of glass scope but DOES inherit the new `font.sans` for free (it already imports `font` from `theme.ts`, `LaunchScreen.tsx:6`).

### Objective

Give Mosaic's floating shell chrome a frosted "liquid glass" treatment — translucent, specular-edged panels — and replace the OS-default `font.sans` with Inter, a highly-readable geometric sans that pairs with glass. Do this without regressing the click-through canvas, cross-DPI seam alignment, or terminal performance.

**User story:** As Blake, running many terminals on a dark multi-monitor canvas, I want the chrome (top bar, wordmark, canvas chips, monitor pips) to read as premium frosted glass with crisp, legible labels, so the instrument panel feels modern — while the canvas underneath stays fully usable and terminals stay fast.

### Decisions

- **D1 (glass primitive):** Vendor a zero-dep CSS glass primitive. Add a new file `src/renderer/styles/glass.ts` exporting a pure `glassPanel(opts) → CSSProperties` helper and a `GLASS_CSS` template-literal block (`backdrop-filter: blur() saturate()` + a low-alpha specular border/highlight; inline `CSSProperties`, matching house style). Do NOT add the npm `liquid-glass-react` package — it renders an interactive wrapper `<div>` around children and uses SVG `feDisplacementMap` filters, which collide with both the `pointerEvents:'none'` click-through fill contract (`AppBar.tsx:138`) and the perf rule keeping glass off the canvas hot path. The primitive must preserve the AppBar's `pointerEvents:'none'` click-through fill, with control clusters opting back in.
- **D2 (visibility over the void):** Make glass visible over the flat `#0b0d12` void by baking a faint, fixed self-supplied sheen (a subtle low-contrast gradient + a low-alpha specular edge) INTO the glass panel itself — chrome-only. Over the flat void there is nothing behind the bar to refract, so the sheen is what makes glass read as glass. Do NOT tint `color.bg` or add a global canvas texture (that would tint the whole canvas/terminal area).
- **D3 (glass surface set):** Glass is strictly limited to four surfaces: `AppBar` bar fill, `TitleBar` wordmark button, the canvas-picker chips (including `+ new`), and the monitor pips. `LaunchScreen` gets the new FONT ONLY — no glass on its tiles, pills, or stage.
- **D4 (typeface):** `font.sans` becomes Inter, loaded offline via `@fontsource/inter` (weights 400/600/700), imported once at `src/renderer/main.tsx`. Swap `font.sans` in `theme.ts` to lead with `"Inter"`, keeping the system stack as fallback. `font.mono` is UNCHANGED — terminals, micro-labels, chips, readouts, and pips keep the mono face.
- **D5 (no hover elasticity):** Glass is static frosted glass — NO hover scale/elasticity transform. Keep the existing `.mosaic-chip` / `.mosaic-brand` color/border hover and `:focus-visible` transitions (`AppBar.tsx:121-125`) exactly as they are.

### Behavior & UX

- The `AppBar` bar fill (`AppBar.tsx:128-152`) becomes a liquid-glass panel: translucent fill + backdrop blur (it already blurs — `AppBar.tsx:146-147`), a saturate so colors behind bleed through, a bright top specular hairline, a soft inner highlight, and the baked fixed sheen from D2 so the panel reads as glass over the flat `#0b0d12` void.
- The picker chips (`AppBar.tsx:194` `styles.chip`), the `+ new` chip (`AppBar.tsx:213` `styles.chipNew`), the monitor pips (`AppBar.tsx:164` `styles.pip`), and the `TitleBar` wordmark button (`TitleBar.tsx:34` `styles.brand`) each become small glass capsules: translucent and edge-lit, with the existing per-channel hue (`channelHue`) tinting the active chip/pip. Active state stays clearly distinguishable (filled hue) from inactive (outlined) to preserve the current affordance, and the dashed `+ new` differentiation is kept.
- Hover/focus behavior is preserved exactly: the `.mosaic-chip` / `.mosaic-brand` hover and `:focus-visible` outline rules (`AppBar.tsx:121-125`) keep working. Per D5, glass adds NO elasticity/scale-on-hover — only the static frosted look plus the existing color/border transition.
- The canvas underneath stays usable: the bar fill remains `pointerEvents:'none'` (`AppBar.tsx:138`) and only the control clusters opt back in (`AppBar.tsx:162` strip, `:192` pills; `TitleBar.tsx:46` brand). Glass introduces NO full-bar interactive overlay — this is the highest-risk regression, ruled out by the vendored CSS-only primitive (D1).
- Typeface: `font.sans` switches from the `system-ui` stack to Inter (D4), affecting the wordmark (`TitleBar.tsx:61`), `LaunchScreen` headings/lede, and the `main.tsx` root font (`main.tsx:50`). `font.mono` (`theme.ts:30`) is untouched — terminals, micro-labels, chips, readouts, and pips all keep the mono face. Contrast on the now-translucent panels must still clear WCAG AA for `color.text` and `color.textDim`; the `textDim` JSDoc "~5.3:1 over the bar" claim (`theme.ts:22`) is re-validated against the final glass alpha (criterion F1-7).
- Reduced motion + no-blur fallback: under `prefers-reduced-motion` (already handled at `AppBar.tsx:125`) the existing color/border transition is disabled; since there is no glass elasticity (D5), nothing else animates. Where `backdrop-filter` is unsupported/disabled, panels fall back to the current opaque-enough `barFill` so chrome never becomes unreadable.

### Implementation approach (cite real files + sequence)

1. **Font first (lowest risk, independently shippable).**
   - `npm i @fontsource/inter` (add to `dependencies`). Offline — no Google Fonts network call, CSP-safe for the sandboxed Electron renderer.
   - Import the three weights once at the renderer entry (`src/renderer/main.tsx`, alongside the imports at `:1-7`): `import '@fontsource/inter/400.css'; import '@fontsource/inter/600.css'; import '@fontsource/inter/700.css';`. electron-vite's renderer bundles the CSS + woff2.
   - Change exactly one token: `theme.ts:31` → `sans: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif'` (keep the system stack as graceful fallback). Do NOT touch `font.mono` (`theme.ts:30`).
   - No component edits needed — `TitleBar` (`:61`), `LaunchScreen`, and `main.tsx` (`:50`) all read `font.sans` from the token, so the swap propagates from one line (the single-source-of-truth guarantee established in SPEC.md (as-built foundation)).

2. **Glass primitive (vendored, zero-dep) — per D1.**
   - Add `src/renderer/styles/glass.ts`: a pure helper exporting `glassPanel(opts) → CSSProperties` and a `GLASS_CSS` template-literal block (specular top border via `::before`, inner highlight via `box-shadow inset`, `backdrop-filter: blur() saturate()`, and the baked fixed sheen from D2). It matches the repo's house style (inline `CSSProperties` + per-component `<style>` blocks; NO CSS files / Tailwind). New glass tokens (fill alpha, blur radius, saturate, specular color/alpha, sheen) live in `theme.ts` next to `color`/`font` so they remain the single source of truth. Keep `glass.ts` Electron-free so it is unit-testable like `theme.ts`/`geometry.ts`.

3. **Apply glass to the four chrome surfaces (no structural/pointer changes) — per D3.**
   - `AppBar.tsx:129` `styles.bar`: merge `glassPanel(...)`; keep `pointerEvents:'none'` (`:138`), `position:'absolute'`, `height:BAR_H`, `zIndex:30`, and the `borderBottom` semantics intact. Add `GLASS_CSS` to the existing `<style>{CSS}` block (`AppBar.tsx:41`/`:120`).
   - `AppBar.tsx:194` `styles.chip`, `:213` `styles.chipNew`, `:164` `styles.pip`: layer glass-capsule styling; preserve `borderRadius`, the active-hue branch (`AppBar.tsx:96-99`), and the dashed `+ new` differentiation.
   - `TitleBar.tsx:34` `styles.brand`: glass capsule; keep `pointerEvents:'auto'` (`:46`) and the 4-tile glyph.
   - Bake the fixed sheen (D2) into `styles.bar` (and optionally chip backgrounds) so glass is visible over flat `#0b0d12`. Do NOT add texture to `color.bg` / the `main.tsx` root (that would tint the whole canvas/terminal area).

4. **Verify the click-through + contrast invariants** (tests below) before merge.

> No transform-center / elasticity guardrail is needed: per D5 there is no hover transform, and none of the four current surfaces center via `transform: translate(-50%,-50%)`, so there is no composed-transform or "stuck-stretched" risk to manage.

### Acceptance criteria (numbered, testable)

1. **F1-1:** `theme.ts` `font.sans` resolves to `"Inter"` as the first family and retains a system fallback; `font.mono` is byte-for-byte unchanged. A unit assertion confirms `font.sans` starts with `"Inter"` and `font.mono` equals its current value.
2. **F1-2:** `@fontsource/inter` is a `dependencies` entry and its weights (400/600/700) are imported exactly once, in `main.tsx`; no runtime network request for fonts. Grep-style test: no `fonts.googleapis.com` / `fonts.gstatic.com` reference anywhere in `src/`.
3. **F1-3:** The `AppBar` bar fill retains `pointerEvents:'none'`; the strip, pills, and `TitleBar` button retain `pointerEvents:'auto'`. An e2e double-click in the bar's empty middle region still spawns a node (proves glass added no blocking overlay).
4. **F1-4:** The canvas-picker `+ new` and channel chips remain operable: the existing e2e ("the canvas picker reassigns this monitor live", `canvas-sync.spec.ts`) still passes unchanged.
5. **F1-5:** Glass panels are visibly distinct from the flat void: an e2e screenshot/computed-style check confirms `styles.bar` has BOTH a non-zero `backdrop-filter` blur AND a self-supplied sheen background (not solely `color.barFill`).
6. **F1-6:** No hover elasticity (D5): a `glass.ts` unit test asserts `glassPanel()` returns no `scale(`/`transform` growth on hover state, and the only `.mosaic-chip`/`.mosaic-brand` transition remains the existing background/border/color one.
7. **F1-7:** Contrast: computed `color.text` and `color.textDim` over the final glass `barFill` alpha (composited over `#0b0d12`) meet WCAG AA (≥4.5:1 for `text`; ≥4.5:1 for `textDim` small text, or document the ratio if `textDim` is treated as decorative). A unit test computes the contrast ratio from the tokens and asserts the threshold, codifying the `theme.ts:22` "5.3:1" claim as an enforced invariant.
8. **F1-8:** Under `prefers-reduced-motion: reduce`, no glass element animates (the existing rule at `AppBar.tsx:125` covers every transition; D5 means there is no separate glass animation to disable).
9. **F1-9:** Where `backdrop-filter` is unavailable, panels fall back to an opaque-enough fill (an `@supports not (backdrop-filter: blur(1px))` branch or the existing `barFill`) so labels stay legible.
10. **F1-10:** `TerminalPane.tsx` and `CanvasView.tsx` render code are unmodified by this work-stream — the diff is limited to `theme.ts`, `main.tsx`, `AppBar.tsx`, `TitleBar.tsx`, new `glass.ts`, `package.json`, and tests.
11. **F1-11:** `npm run typecheck` and `npm run lint` pass with no new errors.

### Testing strategy

**Vitest unit (`tests/unit/`):**
- `theme.test.ts` (new): assert `font.sans` begins with `"Inter"` and includes a system fallback; assert `font.mono` equals its current value (regression guard so a future edit can't silently re-skin terminals); assert any new glass tokens are well-formed (alpha 0–1, blur > 0).
- `glass.test.ts` (new): unit-test the pure `glassPanel()` helper — given tokens it returns `CSSProperties` with `backdropFilter` containing `blur(`, a translucent `background`, a baked sheen, and an inset highlight; assert it emits NO hover scale/transform (D5); with a `reducedMotion`/no-blur fallback flag it omits the blur and uses the opaque fallback. Pure function, no DOM — matches the existing pure-module test pattern.
- `contrast.test.ts` (new): a small pure contrast-ratio function over `color.text`/`color.textDim` composited on `color.bg` through the glass alpha; assert the AA thresholds (criterion F1-7).

> No jsdom/RTL component-render harness exists today (unit tests target pure modules). Component-DOM assertions (pointer-events, computed glass styles) are therefore done in Playwright e2e, not Vitest, to avoid a new test-runtime dependency. Adding jsdom is an Ask-first call.

**Playwright e2e (`tests/e2e/`):**
- `chrome-glass.spec.ts` (new, or extend `canvas-sync.spec.ts`): after entering the workspace, assert `getComputedStyle` on the bar `<header>` has a non-empty `backdropFilter`/`webkitBackdropFilter` AND `pointer-events: none`; assert a chip and the `TitleBar` button report `pointer-events: auto`.
- Click-through regression: double-click in the AppBar's empty middle region and assert `__canvasState()` gained a node (proves glass didn't block the canvas) — reusing the spawn seam already in the suite.
- Font-applied check: assert `getComputedStyle(wordmark).fontFamily` contains `Inter`; assert a `.xterm`/mono element's family still contains the mono stack (terminal font untouched).
- Reuse the existing `+ new` / channel-picker e2e as-is to prove glass chips stay interactive.

### Boundaries

**Always:**
- Keep `theme.ts` the single source of truth — glass tokens + the font swap live there; components read tokens, never hardcode the new font/alpha.
- Preserve the `pointerEvents:'none'` bar fill + `'auto'` control opt-ins exactly (the click-through canvas contract).
- Keep `font.mono` and all `microLabel`/readout/chip mono usage untouched.
- Keep `glass.ts` pure and Electron-free so it stays unit-testable.
- Run typecheck + lint + unit + the relevant e2e before commit.

**Ask-first:**
- Adding any dependency beyond `@fontsource/inter` (e.g. a jsdom/RTL component-test runtime).
- Any change that would touch `color.bg` or the `main.tsx` root background (could tint the canvas/terminals).
- Bundling a different sans than Inter, or extending glass beyond the four chrome surfaces (e.g. onto `LaunchScreen`).

**Never:**
- Apply glass / `backdrop-filter` to `TerminalPane`, `CanvasView`, or any per-node element (perf — compositor cost scales with terminals on screen).
- Re-skin terminal text via `font.mono`.
- Introduce a full-bar interactive wrapper that defeats canvas click-through, or inset the bar into the canvas (breaks cross-DPI seam alignment — see SPEC.md (as-built foundation), §Inherited foundation / lessons #3).
- Load fonts over the network (offline-only; sandboxed renderer with `contextIsolation` on).
- Add the `liquid-glass-react` package (rejected per D1).

### Deferred (fast-follows)

- None — this work-stream defers no real follow-up work.

---

## Feature 2: Ctrl+click a terminal -> animated focal zoom

> Work-stream owner note: this section shares ONE pointerdown-precedence policy with the sibling
> features shift-pan and click-to-raise. The agreed order is **lock > shift-pan > ctrl-zoom > raise
> > normal-interact** (see Cross-Cutting Concerns §1). This section specs only the **ctrl-zoom**
> tier and must not contradict that order.

### Objective

**User story:** *As Blake, running many terminals spread across a zoomed-out canvas, I want to
Ctrl+click a terminal so the canvas smoothly flies to it and frames it full-screen, so I can focus
on one session without manually wheel-zooming and panning to it.*

Ctrl+click (primary button) anywhere on a terminal node animates the shared per-canvas `Camera`
(`{panX,panY,zoom}` in `src/shared/canvas.ts`) so the clicked node is centered and fit to the
viewport, then commits one final `setCamera` so every window of that canvas ends on the same frame.
It reuses the existing focal-zoom math; it adds no new viewport state and no new node state. Scope
is the camera animation + the input gate only — no changes to `TerminalPane`, node rendering, or the
node data model.

### Decisions

These decisions are settled and baked into Behavior / Implementation / Acceptance below. They are
not open for re-litigation at implementation time.

- **D1 — Reach past xterm/`stopPropagation`.** Use exactly ONE capture-phase **native**
  `pointerdown` listener on the viewport container (added in `useCamera.ts`, bound to `containerRef`).
  The capture phase runs before xterm's bubble-phase handlers and before the header's
  `stopPropagation`, so the gate sees every Ctrl+primary press regardless of where on the node it
  lands. `TerminalPane`/xterm wiring is NOT touched.
- **D2 — Ctrl+click anywhere on the node zooms.** A Ctrl+primary press on the header OR the terminal
  body resolves to the same node and zooms it. `startDrag` (`CanvasView.tsx:76`) early-returns when
  `e.ctrlKey` so a modified click never starts a header drag.
- **D3 — Initiator animates locally; others snap.** The animation runs only in the initiating window.
  A single final `setCamera` broadcasts once and snaps all other windows of the canvas to the final
  frame. There is no per-frame IPC fan-out and the other windows do not animate.
- **D4 — Per-frame application is a direct ref write.** Each animation frame writes the interpolated
  camera straight to the world-container `transform` and the grid `background-position` via refs (no
  `setCamera`, no React re-render per frame). Exactly one `setCamera` is committed at the end, after
  which normal store-driven rendering resumes.
- **D5 — The rAF loop lives in a new file.** `src/renderer/canvas/useCameraAnimation.ts` owns the
  animation lifecycle: the `requestAnimationFrame` loop, retarget/cancel handling, and the
  `prefers-reduced-motion` snap path.
- **D6 — Zoom-in only for v1.** "Zoom back out" / restore-prior-camera is out of scope (see Deferred).
  Wheel and pan already zoom out, so shipping zoom-in alone is complete on its own.

### Behavior & UX

- **Trigger:** `pointerdown` with `e.ctrlKey === true` and `e.button === 0` (primary), landing
  anywhere on a terminal node — header or body (D2). xterm swallows pointer events over the terminal
  body and the node header `stopPropagation`s (`CanvasView.tsx:77`), so the gate is the single
  capture-phase native listener on the viewport container (D1). The resolved target is the
  `CanvasNode` whose `data-node-id` ancestor the event hit.
- **Fit math:** compute the zoom that makes the node fill the *available* viewport — window inner
  size minus the 36px `BAR_H` AppBar overlay along the top — with a small margin, then the pan that
  centers the node's world-space center in that available viewport. Clamp target zoom to
  `MIN_ZOOM 0.1` / `MAX_ZOOM 8` (`useCamera.ts:6-7`). Nodes are a fixed `800x480` world px today
  (`CanvasView.tsx:16-17`), so "fit" is well-defined.
- **Animation:** ~220-260ms ease-out, run by a single rAF loop in `useCameraAnimation.ts` (D5),
  interpolating `panX/panY/zoom` from the live camera to the target. Each frame applies the camera by
  direct ref writes to the world-container `transform` and grid `background-position` (D4). Under
  `@media (prefers-reduced-motion: reduce)` the loop is skipped and the fit camera is committed
  immediately (matching the AppBar reduced-motion handling, `AppBar.tsx:125`).
- **Cross-window:** the canvas can span N monitors/windows. Per-frame `setCamera` IPC fan-out is the
  cost to avoid — each `setCamera` pushes a full Scene snapshot to every window of the canvas
  (`canvas-store.ts`; Cross-Cutting §3). The animation runs locally in the initiating window only
  (D3/D4); a single final `setCamera` commits the target camera, broadcasts once, and snaps the other
  windows to the final frame. Other windows do not animate.
- **Idempotent / re-entrant:** Ctrl+clicking another node mid-animation retargets to the new node;
  Ctrl+clicking the already-framed node is a cheap re-fit (near no-op). A wheel, pan, or any external
  `setCamera` cancels the in-flight animation (the camera moved out from under it).
- **Precedence (cross-cutting):** the order **lock > shift-pan > ctrl-zoom > raise > normal-interact**
  holds. If a higher tier (lock or shift-pan, owned by sibling streams) claims the event first,
  ctrl-zoom does not fire. The Ctrl+click must NOT start a pan (the `useCamera.ts:37` gate), must NOT
  type into the terminal, must NOT start a header drag (D2), and must NOT trigger double-click-spawn
  (`CanvasView.tsx:59`).

### Implementation approach (cite real files + sequence)

The change is localized to the renderer canvas layer. No `src/shared` reducer/action changes are
required — the feature only emits the existing `setCamera` action.

1. **New pure helper in `src/shared/geometry.ts`** (keeps math Electron-free + unit-testable,
   matching how `worldContainerTransform` / `screenToWorldPoint` already live there):
   `fitNodeCamera(node: {x,y,width,height}, viewport: {width,height}, opts: {topInset, margin, minZoom, maxZoom, physicalOffset, scaleFactor}): Camera`.
   - Available viewport (physical px) = `viewport.width * scaleFactor` wide and
     `(viewport.height - topInset) * scaleFactor` tall — world is physical px, so the CSS-px viewport
     is scaled by `scaleFactor` exactly as `onWheel` does (`useCamera.ts:84-88`,
     `cx * scaleFactor + physicalOffset.x`).
   - `zoom = clamp(min(availW/(node.width*(1+margin)), availH/(node.height*(1+margin))), minZoom, maxZoom)`.
   - Solve `panX/panY` so the node center lands at the available-viewport center, by inverting the
     same relation `onWheel` uses (`panX = panX + (screenPhys + physicalOffset)*factor`) — i.e.
     require `screenToWorldPoint(centerOfAvailViewport) === nodeCenter`. The helper accounts for
     `physicalOffset` and `topInset` (the 36px bar consumes the top of the window).
   - Pure and deterministic (same signature style as `monitorWorldOffset`).

2. **New `src/renderer/canvas/useCameraAnimation.ts`** (D5): owns the camera tween. Given a target
   `Camera` it runs a `requestAnimationFrame` ease-out loop, writing the interpolated camera locally
   each frame via the ref mechanism in step 4 (D4). On the final frame it dispatches ONE
   `dispatchCanvas({type:'setCamera', canvasId, camera: target})` (`store.ts:19`). It exposes
   `animateTo(target)` and `cancel()`; it cancels on a competing camera change, on unmount, and under
   `prefers-reduced-motion` it skips interpolation and jumps straight to the single `setCamera`. The
   hook owns all end-paths (target reached, retargeted, cancelled, unmount).

3. **Input gate in `useCamera.ts` `onPointerDown` (line 32)** — add the ctrl-zoom tier ABOVE the pan
   gate at line 37, respecting the shared precedence (the lock and shift-pan checks owned by sibling
   streams come first):
   `if (e.button === 0 && e.ctrlKey) { const nodeEl = (e.target as HTMLElement).closest('[data-node-id]'); if (nodeEl) { e.preventDefault(); e.stopPropagation(); onCtrlZoomNode(nodeEl.getAttribute('data-node-id')); return; } }`
   This is the single capture-phase native listener on the viewport container (`useCamera` binds to
   `containerRef`, `useCamera.ts:29,92`); registering it in the **capture phase** is what lets it beat
   both xterm and the header (D1).

4. **Wiring in `CanvasView.tsx`:** `CanvasView` already resolves `camera`, `physicalOffset`,
   `scaleFactor`, `nodes`, `canvasId` (`CanvasView.tsx:32-37`) and owns `containerRef`. Pass an
   `onCtrlZoomNode(nodeId)` callback into `useCamera` (extend its signature, `useCamera.ts:16-22`)
   that looks up the node, computes `fitNodeCamera(...)` from live `stateRef` values
   (`CanvasView.tsx:43-46`), and calls the animation hook's `animateTo`.
   - **Per-frame application (D4):** the world container transform is derived from `camera`
     (`CanvasView.tsx:136`, `worldContainerTransform`). To animate locally without a `setCamera`
     round-trip per frame, each frame writes the `transform` on the world container directly
     (`CanvasView.tsx:171-178`) and `background-position` on the grid `viewport`
     (`CanvasView.tsx:149`) via refs. On the final frame the single `setCamera` is dispatched and the
     normal store-driven render takes over. This avoids both the IPC fan-out and a React re-render per
     frame.
   - **`startDrag` guard (D2):** add `if (e.ctrlKey) return;` at the top of `startDrag`
     (`CanvasView.tsx:76`) so a Ctrl+primary press on the header falls through to the capture-phase
     gate instead of starting a node drag. Keep it a single, easily-vetoable guard so a
     higher-precedence lock stream can wrap it (Cross-Cutting §1).

5. **Test seam:** the camera already round-trips through `__canvasState` used by the canvas-sync e2e
   (`tests/e2e/canvas-sync.spec.ts:16`), which is sufficient to assert the committed frame; extend the
   existing `window.__diag` (`CanvasView.tsx:158-167`) only if a window's live mid-animation camera is
   needed in a test.

**Sequence of commits (suggested):** (a) add `fitNodeCamera` + unit tests; (b) add
`useCameraAnimation.ts` with the reduced-motion path; (c) wire the capture-phase gate in
`useCamera`/`CanvasView` plus the `startDrag` Ctrl guard; (d) e2e.

### Acceptance criteria (numbered, testable)

1. **F2-A1 — fit zoom.** `fitNodeCamera` returns a `zoom` such that the node's binding dimension fits
   the available viewport (window height minus `BAR_H=36`, times `scaleFactor`) within the configured
   margin, and never returns `zoom < 0.1` or `zoom > 8`.
2. **F2-A2 — fit pan/center.** `fitNodeCamera` returns `panX/panY` that place the node's world-space
   center at the center of the available viewport: feeding the result camera back through
   `screenToWorldPoint` at the available-viewport center pixel yields the node center (within float
   tolerance), for `scaleFactor` ∈ {1, 1.25} and a non-zero `physicalOffset`.
3. **F2-A3 — committed frame.** Ctrl+click (primary button) on a terminal node animates and ends with
   a single `setCamera` whose camera equals `fitNodeCamera(...)` for that node; the canvas's
   `__canvasState` camera matches the fit target after the animation settles.
4. **F2-A4 — no side effects.** Ctrl+click does NOT pan (no camera drift inconsistent with the fit
   target), does NOT spawn a node (node count unchanged), does NOT start a header drag (node `x`/`y`
   unchanged), and does NOT leave a pan listener attached (a subsequent plain hover does not move the
   camera).
5. **F2-A5 — reduced motion.** With `prefers-reduced-motion: reduce`, Ctrl+click commits the fit
   camera in a single `setCamera` with no multi-frame tween (the camera goes directly to target).
6. **F2-A6 — one setCamera.** During the local animation, NO `setCamera` is dispatched except the
   final one — exactly one `setCamera` per Ctrl+click, regardless of animation duration — proving the
   per-frame IPC fan-out is avoided (D3/D4).
7. **F2-A7 — retarget.** Ctrl+clicking node B while the animation to node A is in flight ends on B's
   fit camera (A's animation is cancelled, no stuck intermediate frame).
8. **F2-A8 — cancel on competing input.** A wheel/pan during the animation cancels it (the final
   camera reflects the user input, not the abandoned fit target).
9. **F2-A9 — anywhere on node.** Ctrl+click on the node **header** behaves identically to Ctrl+click
   on the **body**: both resolve to the same node and zoom it, and neither starts a header drag (D2).
10. **F2-A10 — cross-window snap.** A single final `setCamera` snaps every other window of the canvas
    to the fit target; other windows do not animate, and their mirrored camera ends equal to the
    initiator's (D3).

### Testing strategy

**Vitest unit (new `tests/unit/geometry.test.ts` cases, matching its existing factory style
`mon(...)`/`display(...)` and `toBeCloseTo` usage):**
- `fitNodeCamera`: zoom clamps to MIN/MAX (giant node -> 0.1; tiny node -> 8 cap) — F2-A1.
- `fitNodeCamera`: round-trip — `screenToWorldPoint(availViewportCenter, result, physicalOffset, scaleFactor)` ≈ node center, parameterized over `scaleFactor ∈ {1, 1.25}` and `physicalOffset ∈ {0, 1920}` (mirrors the dpi-alignment offsets at `dpi-alignment.spec.ts:88`). This is the load-bearing test; per the project's lessons assert an **absolute** camera with ≥2 non-identity params and `zoom !== 1`, not just a round-trip — F2-A2.
- `fitNodeCamera`: top inset — increasing `topInset` shifts `panY` so the node center sits below the 36px bar region, not at the raw window center.
- `useCameraAnimation` (with faked rAF + timers): emits exactly one `setCamera` commit (F2-A6); the reduced-motion path skips interpolation and commits immediately (F2-A5); `cancel()` stops further frames (F2-A8); a second `animateTo` mid-flight retargets cleanly (F2-A7).

**Playwright e2e (new `tests/e2e/ctrl-zoom.spec.ts`, modeled on `canvas-sync.spec.ts` — launch, enter
workspace, read `__canvasState`):**
- Seed/spawn a node, Ctrl+click it (`page.keyboard.down('Control')` + `page.mouse.click` on the node
  rect, then `keyboard.up`), poll `__canvasState().cameras[id]` and assert it equals the expected fit
  camera computed from the known node size + window inner size — F2-A3.
- Assert node count is unchanged (no spawn), node `x`/`y` unchanged (no header drag), and a plain
  pointer hover afterward does not change the camera (no leaked pan) — F2-A4, F2-A9.
- Ctrl+click on the header region and on the body region; assert both land the same fit camera — F2-A9.
- Using the existing `MOSAIC_FAKE_DISPLAYS` multi-window injection rig, assert a second window's
  mirrored camera ends equal to the initiator's — i.e. the final snap syncs even though only the
  initiator animated — F2-A10.

### Boundaries

**Always:**
- Reuse `geometry.ts` world↔screen helpers and the `onWheel` focal formula; keep new math pure and in
  `geometry.ts`.
- Commit the final camera via the existing `setCamera` action / `dispatchCanvas` path — one source of
  truth (`canvas.ts:115`, `store.ts:19`).
- Clamp to `MIN_ZOOM 0.1` / `MAX_ZOOM 8`; account for the 36px `BAR_H` top inset.
- Honor `prefers-reduced-motion` (D6 ships zoom-in; the reduced-motion path snaps instead of tweening).
- Cover all animation end-paths (target reached, retargeted, cancelled by competing camera change,
  unmount) in `useCameraAnimation.ts`, mirroring the drag end-path discipline in lessons #6.
- Keep the precedence guards single and easily-vetoable so a lock stream can wrap them (Cross-Cutting §1).

**Ask-first:**
- Adding any new field to `Camera`, `CanvasNode`, `CanvasAction`, or `Scene`.
- Introducing an animation/tween library (none exists today; the design is hand-rolled rAF in
  `useCameraAnimation.ts`).
- Animating the OTHER windows of the canvas instead of snapping them (cross-window sync cost) — D3
  snaps by design.
- Persisting or remembering a pre-zoom camera for "zoom back out" (see Deferred).

**Never:**
- Dispatch `setCamera` per animation frame (N-window IPC fan-out — explicitly the thing to avoid;
  Cross-Cutting §3).
- Modify `TerminalPane`/xterm rendering or the node data model for this feature.
- Add a z-index / raise behavior here (that is the sibling click-to-raise stream; nodes have no
  z-index — `canvas.ts:14-25`).
- Break the shared pointerdown precedence (lock > shift-pan > ctrl-zoom > raise > normal-interact).

### Deferred (fast-follows)

- **Zoom back out / restore prior camera (D6).** Snapshot the pre-zoom `Camera` on Ctrl+click and
  restore it on a follow-up gesture (e.g. Ctrl+click empty background or a repeat Ctrl+click on the
  framed node). Additive only — requires remembering a per-window pre-zoom camera; not needed for v1
  since wheel and pan already zoom out.

> See SPEC.md (as-built foundation) for the inherited multi-monitor engine, PTY lifecycle, and
> persistence model this feature builds on; it remains the authority for anything this overhaul does
> not touch.

---

## Feature 3: Shift+drag pans the canvas even over a terminal/object

### Objective

Let the user pan the canvas from anywhere — including directly on top of a terminal node — by holding **Shift** while pressing and dragging the primary mouse button. Without Shift, pressing on a terminal interacts with it exactly as it does today (typing, xterm selection, header drag). This adds one modifier-gated path; it changes no existing no-modifier behavior.

**User story:** *As a user who likes the current canvas controls, I want to hold Shift and click-drag to pan the canvas even when my cursor is over a terminal or object, so I can reposition my view without first hunting for empty background — and when I don't hold Shift, the terminal behaves exactly as it does now.*

### Decisions

These are resolved and baked into Behavior, Implementation, and Acceptance below.

- **D1 — Suppress xterm selection via a capture-phase interceptor (no `TerminalPane` change).** A capture-phase `pointerdown` listener on the viewport container (`containerRef`) calls `preventDefault()` + `stopPropagation()` for Shift + primary button, so xterm never begins a selection. `TerminalPane.tsx` / `usePty.ts` / xterm wiring are untouched. The pan path is then entered by widening the pan gate (`useCamera.ts:37`) to include `e.shiftKey && e.button === 0`, plus a Shift-aware early return in `startDrag`.
- **D2 — Shift+drag over a node PANS** (matches the request). Alt and Ctrl over a node are reserved for any future multi-select; this feature does not consume them.
- **D3 — Pan mode is latched at pointerdown.** Releasing Shift mid-drag keeps panning until pointerup. The gesture's mode is decided once, at pointerdown, and held for the whole drag (matches the existing capture-based pan lifecycle).
- **D4 — Extract a pure `isPan(e)` predicate** and unit-test it in `tests/unit/use-camera.test.ts`, so the gate logic is verifiable without a DOM.
- **D5 — Cursor = `grabbing` only during an active Shift-pan.** No hover-time `grab` hint over terminals; the cursor changes only for the duration of the gesture.

### Behavior & UX

- **No modifier (unchanged):** primary-button press on empty background pans (today's `e.target === el` path); press on a node header drags the node (`startDrag`, `CanvasView.tsx:76`); press on the terminal body types/selects in xterm. Middle-button still pans anywhere (`e.button === 1`). Wheel still zooms.
- **Shift held + primary press anywhere → pan** (D2). This includes empty background, a node header, and a terminal body. The drag pans the shared camera using the exact same math as today's empty-background pan (`useCamera.ts:54-60`). Shift-drag NEVER moves a node and NEVER (per the precedence policy) raises a node.
- **Shift-drag that starts on a node:** pans, does not drag the node. The gesture's mode is latched at pointerdown (D3) — releasing Shift mid-drag does not abort the pan; it continues until release, like today's capture-based pan lifecycle.
- **xterm selection suppression while Shift-panning (D1):** the pan wins over xterm's native Shift+click selection. While the Shift-pan gesture owns the pointer, xterm must not begin a selection. xterm's **keyboard** Shift bindings (notably Ctrl+Shift+C copy, `TerminalPane.tsx:55-62`) remain fully intact — only pointer-driven selection during an active Shift-pan is suppressed.
- **Cursor feedback (D5):** while a Shift-pan is in progress, the container cursor reads `grabbing` (the viewport default is `grab`, `CanvasView.tsx:150`). The cursor reverts to the default on gesture end. There is no hover-time cursor hint over terminals.
- **Single-monitor scope:** Shift-pan only moves the camera (no node hand-off), so it needs none of the cross-window broadcast machinery node drag uses. It works per-window on the window the gesture starts in, exactly like today's background pan.

### Precedence (cross-cutting)

The shared order **lock > shift-pan > ctrl-zoom > raise > normal-interact** must hold. This stream owns the **shift-pan** tier: when `e.shiftKey && e.button === 0`, the node-drag/raise path is short-circuited (the `startDrag` Shift early return) and normal xterm interaction is suppressed (the capture-phase interceptor). Lock and ctrl-zoom are owned by sibling streams; keep the Shift decision behind a **single guard** (the `isPan` predicate plus the `startDrag` Shift check) so a higher-precedence lock stream can wrap/veto it without forking the gate logic.

### Implementation approach

Changes land in two files. Two real obstacles motivate this: (1) the pan gate rejects presses over nodes, and (2) header `stopPropagation` and xterm pointer-swallowing mean a press over a node never reaches the container's `pointerdown` listener at all.

**1. Extract a pure `isPan` predicate and widen the pan gate — `src/renderer/canvas/useCamera.ts:37` (D4).**
Today: `if (e.target !== el && e.button !== 1) return;`
Extract a pure, DOM-free predicate so it is unit-testable, then gate on it:
```ts
// pure — exported for tests
export const isPan = (e: { target: EventTarget | null; button: number; shiftKey: boolean }, el: EventTarget) =>
  e.target === el || e.button === 1 || (e.shiftKey && e.button === 0);
// in onPointerDown:
if (!isPan(e, el)) return;
```
The rest of `onPointerDown` (lines 38-72: `preventDefault`, `setPointerCapture`, the `move`/`end` lifecycle with the `buttons === 0` end-guard, blur/cancel cleanup) is reused unchanged. This fixes Shift-drag starting on **empty background or anywhere the event reaches `el`**, but not yet over a node, because of obstacle (2).

**2. Bypass header `stopPropagation` for Shift — `src/renderer/canvas/CanvasView.tsx:76-83` (`startDrag`).**
Today `startDrag` unconditionally calls `e.stopPropagation()` (line 77), which prevents a header press from bubbling to the container's `pointerdown`. Gate it on Shift so a Shift-press over a header falls through to the camera pan instead of starting a node drag:
```ts
const startDrag = (e: ReactPointerEvent, node: CanvasNode): void => {
  if (e.shiftKey) return; // Shift = pan the canvas; let it reach useCamera's container listener
  e.stopPropagation();
  ...
};
```
Returning early (instead of stopping propagation) lets the same React `pointerdown` bubble to the container's native listener, where step 1's widened gate catches it.

**3. Capture-phase interceptor over the terminal body + xterm-selection suppression (D1, load-bearing).**
The terminal body is the xterm DOM inside `TerminalPane` (`CanvasView.tsx:185-187`). xterm attaches its own pointer listeners and may `preventDefault`/consume the press for selection, so the press may not reach the container and xterm may start a Shift+click selection. Bind the camera `pointerdown` listener (or a thin sibling listener) in the **capture phase** on `containerRef` so it runs before xterm's bubble-phase handlers. When `e.shiftKey && e.button === 0`, call `e.preventDefault()` and `e.stopPropagation()` there, then run the existing pan path. Capture-phase + `stopPropagation` prevents xterm from ever seeing the press, killing selection-start without touching `TerminalPane`. All logic stays in `useCamera.ts` / `CanvasView.tsx`.

**4. Cursor (D5).** Set `cursor: grabbing` on the container for the duration of the gesture (set on pointerdown when the Shift-pan is claimed, cleared on every end-path). Do not add a hover-time `grab` hint over terminals.

**Sequence of changes:** (a) extract `isPan` and widen the gate in `useCamera.ts`; (b) add the Shift early return in `startDrag`; (c) move the container `pointerdown` listener to the capture phase (or add a capture-phase Shift interceptor), calling `preventDefault` + `stopPropagation` for Shift + primary so xterm never starts selection; (d) set `cursor: grabbing` for the gesture duration and clear it on all end-paths. Steps (a)–(c) are mandatory; (c) is the load-bearing fix for "over a terminal." No changes to `applyCanvasAction`, the store, IPC, or the node-drag broadcast.

### Acceptance criteria

1. With no modifier, a primary-button press-drag on empty background pans the camera (unchanged from today).
2. With no modifier, a primary-button press-drag on a node header moves the node (unchanged); a press on the terminal body types/selects in xterm (unchanged).
3. Holding **Shift** + primary press-drag on **empty background** pans the camera.
4. Holding **Shift** + primary press-drag starting on a **node header** pans the camera and does **not** move the node (node `x`/`y` unchanged).
5. Holding **Shift** + primary press-drag starting on a **terminal body** pans the camera.
6. During a Shift-pan over a terminal, xterm does **not** create a text selection (`term.getSelection()` stays empty for that gesture), confirming the capture-phase interceptor suppressed selection-start.
7. Ctrl+Shift+C copy and all other xterm keyboard behavior remain unchanged when no pan gesture is active.
8. Middle-button pan and wheel-zoom remain unchanged.
9. The gesture's mode is latched at pointerdown: releasing Shift mid-drag continues the pan to release; all camera end-paths (`pointerup`, `buttons === 0`, `pointercancel`, window `blur`) still terminate it (no wedged/leaked listener).
10. The cursor reads as `grabbing` while a Shift-pan is in progress, and reverts to the default once the gesture ends.
11. A Shift-pan never raises a node (no z-order/raise side effect), consistent with the precedence policy.
12. `isPan` returns `true` for `{target:el, button:0, shiftKey:false}`, `{button:1}`, and `{shiftKey:true, button:0}`; returns `false` for `{target:notEl, button:0, shiftKey:false}` and `{shiftKey:true, button:2}` (Shift+right-click is not a pan).

### Testing strategy

**Vitest unit — new `tests/unit/use-camera.test.ts` (D4):**
- `isPan(e, el)` predicate (pure, no DOM): asserts `true` for `{target:el, button:0, shiftKey:false}`, `{button:1}`, `{shiftKey:true, button:0}`; asserts `false` for `{target:notEl, button:0, shiftKey:false}` and `{shiftKey:true, button:2}` (Shift+right-click is not a pan) (criterion 12). This is the cleanest pure-logic seam — the predicate is unit-testable without a DOM.
- `startDrag` Shift guard (jsdom + a synthetic `ReactPointerEvent`): when `shiftKey:true`, `startDrag` must NOT call `useCanvasStore.setState` / `window.mosaic.canvas.setDrag` and must NOT call `stopPropagation`; when `shiftKey:false`, it calls `stopPropagation` and sets the drag (today's behavior). Spy on `e.stopPropagation` and on the mosaic API.
- Pan-math reuse: a Shift-initiated pan produces the same `setCamera` delta as a middle-button pan for an identical pointer delta (guards against accidentally forking the math).

**Playwright e2e — extend `tests/e2e/canvas-sync.spec.ts` (camera assertions live here):**
- *"Shift+drag over a terminal pans the shared camera"*: locate this window's node (`[data-node-id]`), read `panX` via `__canvasState!().cameras[id].panX`, then `keyboard.down('Shift')` → `mouse.move` over `[data-node-id="${id}"] .xterm` → `mouse.down()` → `mouse.move(steps)` → `mouse.up()` → `keyboard.up('Shift')`; assert `panX` changed.
- *"Shift+drag on a node header pans but does not move the node"*: capture node `x` and camera `panX`; perform a Shift-drag on the header (`[data-node-id] > div`, per `terminal.spec.ts:54`); assert node `x` is unchanged AND `panX` changed.
- *"Shift+drag over a terminal does not select text in xterm"* (highest-risk test): after the Shift-pan over `.xterm`, assert the terminal selection is empty (evaluate `getSelection()` via a `window.__terminals`-style accessor, or assert no `.xterm-selection-layer` highlight) — proving the capture-phase interceptor (D1) suppressed selection.
- *"release-Shift-mid-drag keeps panning"* (D3): start a Shift-pan, `keyboard.up('Shift')` mid-drag, continue `mouse.move`, then `mouse.up`; assert the camera kept panning through release and the listener cleaned up (a subsequent plain hover does not move the camera).
- *"no-Shift drag on a terminal body still types/selects (regression)"*: confirm a plain click-type on `.xterm` still routes to the PTY (mirror of `terminal.spec.ts:39-47`).
- Keep/confirm the existing *"middle-button drag pans"* test (`canvas-sync.spec.ts:60`) still passes.

### Boundaries

**Always:**
- Reuse the existing pan lifecycle in `useCamera.ts` (capture, `move`, `end`, `buttons === 0` guard, blur/cancel cleanup). Do not fork the pan math.
- Keep the Shift logic behind a single, easily-vetoable guard (the `isPan` predicate + the `startDrag` Shift check) so a future lock stream can wrap it per the precedence policy (lock > shift-pan > ...).
- Latch the pan mode at pointerdown (D3) and clear the `grabbing` cursor on every end-path.
- Leave all no-modifier behavior byte-for-byte unchanged.

**Ask-first:**
- Any change inside `TerminalPane.tsx`. The decision (D1) is to suppress xterm selection from the capture-phase interceptor in `CanvasView`/`useCamera`; only touch `TerminalPane` if that interceptor provably cannot do the job, and only after approval.
- Adding a new design token to `theme.ts` for cursor state (today the cursor is a literal in `CanvasView.tsx:150`).
- Any keybinding-registry refactor — input is intentionally ad hoc today; do not introduce a registry under this feature.

**Never:**
- Make Shift-drag move or raise a node.
- Break Ctrl+Shift+C copy or any xterm keyboard handling.
- Touch `applyCanvasAction`, the store, IPC, or the cross-window node-drag broadcast.
- Add an animation/tween library or any new dependency.

### Deferred (fast-follows)

- None — this work-stream defers no real follow-up work.

---

## Feature 4: Clicking an overlapping terminal raises it to the top

### Objective

**User story:** *As Blake, when terminals overlap on a canvas, the one I click should come to the top layer so nothing blocks it.*

When two or more terminal nodes overlap on a canvas, a left-button pointerdown on a node brings that node to the front of its canvas's node order so it is fully visible and interactable, with no other node painting over it (within the world container). The raise is shared across every window of the canvas (cross-window, like all canvas state) and lasts for the rest of the session.

**Scope note — "top layer":** the top of the *node stacking order within the world container*, NOT above the shell `AppBar` (`zIndex:30`), which is a pointer-transparent overlay sibling and must keep floating above all nodes. This feature is about terminals not blocking each other, never about covering the chrome.

### Decisions

- **D-Q1 — Session-only stacking via reinsert order (no persistence, no numeric `z`).** Raise is implemented as a new `raiseNode` action in `applyCanvasAction` (`src/shared/canvas.ts`) that re-inserts the node's key last in the `nodes` Record. Render order stays `Object.values` insertion order = DOM order, which keeps nodes below the `AppBar`'s `zIndex:30` overlay. Node order is intentionally NOT persisted (consistent with X-Q2 and the existing "node edits aren't persisted" policy), so stacking dies with the session. The reducer's no-op-returns-same-reference guard skips redundant broadcasts.
- **D-Q2 — Raise is dispatched explicitly, with no event-ordering assumption.** `raiseNode` is dispatched at the **top of `startDrag`** (so dragging a node from behind raises it) AND on a left-button pointerdown on the node wrapper (so a body click raises it). Both paths dispatch directly rather than relying on bubble-order between the wrapper handler and the header's `stopPropagation`.
- **D-Q3 — Raise and focus are decoupled.** Raise affects node order only. Keyboard focus stays xterm-local via xterm's existing `term.focus()` on interaction; no cross-window `focusedNodeId` concept is introduced.
- **D-Q4 — Left button only; modifiers defer to siblings.** Raise fires only on `e.button === 0`. It is skipped when `e.shiftKey` is held (Shift-pan wins) and when `e.ctrlKey` is held (ctrl-zoom wins). Middle-button (pan) and right-button pointerdowns never raise.
- **Stable-key safeguard.** xterm must NOT lose its canvas/scroll/PTY state when the DOM reorders. React keys are already stable (`key={n.id}`) and `TerminalPane` is memoized on `id`, so React MOVES the existing DOM node instead of remounting. This is an existing invariant the feature depends on and is asserted as an explicit acceptance criterion (#9) — no `TerminalPane`/`usePty` change.

### Behavior & UX

- **Trigger:** a normal-priority (no-modifier) left-button (`e.button === 0`) pointerdown anywhere on a node — header or terminal body — raises that node to the front of its canvas's node order (D-Q2, D-Q4).
- **Precedence (cross-cutting):** the shared order is `lock > shift-pan > ctrl-zoom > raise > normal-interact`. Raise fires only when no higher-priority gesture claims the pointerdown. Concretely, this feature MUST skip raise when `e.shiftKey` is held (reserved for shift-pan), when `e.ctrlKey` is held (reserved for ctrl-zoom), and (when Feature 6 lands) when `scene.locked` is true. Since the sibling features are not all built yet, this spec gates on the modifier keys directly and documents the ordering so the siblings slot in without contradiction; the gate is written as an easily-vetoable guard a lock check can wrap (D-Q4).
- **Already-on-top is a no-op:** clicking the frontmost node dispatches an action the reducer collapses to the same state reference, so no broadcast occurs. Typing into the already-top terminal therefore never triggers layout churn or a re-broadcast on each keystroke's initial pointerdown (D-Q1).
- **Drag also raises:** dragging a node's header (`startDrag`) raises it as well, so a node grabbed from behind comes forward as it moves. The raise is dispatched at the top of `startDrag` (D-Q2), independent of the wrapper handler.
- **Raise and focus are decoupled (D-Q3):** raising a node moves only its DOM/paint order. Its terminal stays focused via xterm's existing `term.focus()` on interaction; no new focus state and no cross-window "focused node" are introduced.
- **No visual animation:** the node re-renders at the front in a single frame. No tween library exists; none is added.
- **Terminal state survives the reorder:** the raised terminal's xterm buffer, scrollback, selection, and PTY connection are unchanged — only its DOM/paint order moves (D-Q1 reinsert keeps React keys stable).

### Implementation approach

Implementation is **DOM/insertion-order reinsert via a new `raiseNode` action** — no persisted `z` field, no `PersistedLayout` version bump (D-Q1). Render order today is purely the insertion order of the `nodes` Record:

- `viewForDisplay` builds the node list with `Object.values(scene.canvas.nodes).filter(...)` (`src/shared/canvas.ts:173`); `Object.values` preserves the Record's string-key insertion order.
- `CanvasView` renders `nodes.map((n) => <div key={n.id} …>)` with no `z-index` (`src/renderer/canvas/CanvasView.tsx:180-189`), so later-in-array = painted on top.

So "raise to top" == move the node's key to the end of the `nodes` Record. Sequence of changes:

1. **`src/shared/canvas.ts` — add the action + reducer case.**
   - Extend the `CanvasAction` union (`canvas.ts:93-98`) with `{ type: 'raiseNode'; id: NodeId }`.
   - Add a `case 'raiseNode'` to `applyCanvasAction` (`canvas.ts:105-131`). If the node is missing OR already the last key of `state.nodes`, return `state` (same reference — matching the existing no-op guards at `canvas.ts:121` and `canvas.ts:125`, which the store relies on to skip broadcasts at `canvas-store.ts:86-90`). Otherwise rebuild `nodes` with the target key reinserted last:
     ```ts
     case 'raiseNode': {
       const node = state.nodes[action.id];
       if (!node) return state;
       const keys = Object.keys(state.nodes);
       if (keys[keys.length - 1] === action.id) return state; // already on top
       const nodes: Record<NodeId, CanvasNode> = {};
       for (const k of keys) if (k !== action.id) nodes[k] = state.nodes[k];
       nodes[action.id] = node;
       return { ...state, nodes };
     }
     ```
   - This keeps the reducer pure and Electron-free, so it stays exhaustively unit-testable like the rest of the file.

2. **`src/renderer/canvas/CanvasView.tsx` — dispatch the raise (D-Q2, D-Q4).**
   - Add an `onPointerDown` to the node wrapper `<div data-node-id={n.id}>` (`CanvasView.tsx:181`). It runs the precedence gate, then dispatches: `if (e.button !== 0 || e.shiftKey || e.ctrlKey) return; dispatchCanvas({ type: 'raiseNode', id: n.id });`. Do NOT `stopPropagation` here — the pan gate at `useCamera.ts:37` already ignores left-button pointerdowns whose `e.target !== el` (a node child), so a body click won't pan; leaving propagation intact also lets the future ctrl-zoom / shift-pan capture listeners still observe the event.
   - The header's `startDrag` (`CanvasView.tsx:76-83`) keeps its `stopPropagation`. To make drag raise without depending on bubble ordering, dispatch `raiseNode` **explicitly at the top of `startDrag`** (D-Q2), after the same left-button / modifier guard, before `e.stopPropagation()`.
   - **No-op-same-reference guard:** the redundant-broadcast skip lives in main (`canvas-store.ts:86-90` returns early when the reducer returns the same reference), so the renderer may dispatch freely; the reducer's "already on top" check is what makes repeated clicks on the top node cheap.

3. **No changes needed** to: `store.ts` (the mirror is generic over `CanvasAction`), `ipc.ts` (`CanvasChannel.Action` forwards any action to `store.dispatch`, `ipc.ts:38`), preload (`dispatch` is action-generic, `types.ts:128`), or persistence (node order is intentionally NOT persisted — `index.ts:134` "node edits aren't persisted"; raise is a node edit, so per D-Q1 it correctly dies with the session).

4. **xterm-survives-reorder safeguard (verify, don't change rendering):** React reconciles by `key`. Keys are already stable (`key={n.id}`, `CanvasView.tsx:181`) and `TerminalPane` is memoized on `id` (`TerminalPane.tsx`). When the array reorders, React MOVES the existing DOM node instead of remounting, so the xterm canvas/WebGL context and PTY subscription persist. The testing strategy adds an explicit regression test for this rather than any code change to `TerminalPane`/`usePty`.

### Acceptance criteria

1. `applyCanvasAction(state, { type: 'raiseNode', id })` returns a new state whose `Object.keys(nodes)` ends with `id`, preserving the relative order of all other keys.
2. Raising a node that is already the last key returns the **same** state reference (`toBe`), so no broadcast occurs.
3. Raising a missing/unknown node id returns the **same** state reference (no throw, no-op).
4. `raiseNode` never mutates the input state (frozen-input test passes) and leaves the node's own fields (`x,y,width,height,ptyId,canvasId`) untouched.
5. In a window rendering two overlapping nodes A (added first) then B, a left-button pointerdown on A reorders the DOM so A's `[data-node-id]` element is the last node child of the world container (paints on top); a subsequent left-button pointerdown on B raises B above A.
6. A left-button pointerdown on a node while `shiftKey` is held dispatches **no** `raiseNode` (shift-pan wins); same for `ctrlKey` (ctrl-zoom wins); and a middle- or right-button pointerdown on a node dispatches **no** `raiseNode` (D-Q4).
7. Dragging a node's header raises that node (it ends up last in node order) in addition to moving it, via the explicit dispatch at the top of `startDrag` (D-Q2).
8. Raising is cross-window: in a two-window canvas, a raise dispatched from window 1 reorders the mirrored `nodes` in window 2's scene the same way (verified via the broadcast scene / `__canvasState`).
9. Raising a node does NOT remount its terminal: the xterm instance and its PTY subscription for that node id are the same object before and after the raise (no new `pty.spawn`; scrollback and any active selection intact). This holds for repeated raises (D-Q1 stable-key safeguard).
10. Raise does not change keyboard focus modeling: no `focusedNodeId` is introduced and focus stays xterm-local (D-Q3); the raised node never paints above the `AppBar` (`zIndex:30` overlay stays on top) and the world container's stacking context is unchanged.

### Testing strategy

**Vitest unit — `tests/unit/canvas-reducer.test.ts` (extend the existing `describe('nodes')`):**
- `raiseNode` moves an interior node to the end of `Object.keys(nodes)` while preserving the order of the rest (criterion 1). Use three nodes n1,n2,n3; raise n1; assert keys `['n2','n3','n1']`.
- Raising the last node returns the same reference: `expect(applyCanvasAction(s, {type:'raiseNode', id:'n3'})).toBe(s)` (criterion 2).
- Raising a ghost id returns the same reference (criterion 3), mirroring the existing missing-id no-op test.
- Frozen-input no-mutation + fields-untouched (criterion 4), mirroring the existing `moveNode` immutability test.

**Vitest unit — `tests/unit/canvas-view.test.ts` (assert via `viewForDisplay` ordering, since no DOM render harness exists):**
- After `raiseNode`, `viewForDisplay(scene, displayId)?.nodes.map(n => n.id)` reflects the new front-most-last order for BOTH windows of a shared canvas (criterion 8), reusing the two-monitor `baseScene()` fixture.

**Vitest unit — precedence gate (pure helper):** extract the gate decision into a tiny pure function `shouldRaiseOnPointerDown({ button, shiftKey, ctrlKey })` and unit-test that it returns `false` when `button !== 0`, when `shiftKey` is held, or when `ctrlKey` is held, and `true` for a plain left-button press (criterion 6, D-Q4). This keeps the policy testable without a DOM.

**Playwright e2e — new `tests/e2e/raise.spec.ts` (modeled on `canvas-sync.spec.ts`):**
- Spawn two overlapping nodes (double-click twice at near-identical canvas points, or dispatch two `addNode`s with overlapping rects), then `page.mouse.click` on the rear node's region; assert via `__canvasState` that `Object.keys(nodes)` now ends with the clicked node's id (criteria 5, 7).
- Type a few characters into the rear terminal, raise the other node, then raise the first back; assert the scrollback / typed text is still present (criterion 9 — xterm survives reorder, D-Q1 safeguard). Use the terminal smoke helpers from `tests/e2e/terminal.spec.ts`.
- Assert that a Shift-held click and a Ctrl-held click on a node do NOT change `Object.keys(nodes)` order (criterion 6).
- Optionally assert the raised node's `[data-node-id]` is the last child of the world container in the DOM.

### Boundaries

- **Always:** mutate the source of truth only via the new `raiseNode` case in `applyCanvasAction` (`src/shared/canvas.ts`); keep the reducer pure and Electron-free; preserve the same-reference no-op contract so redundant broadcasts are skipped; keep React keys stable (`key={n.id}`) so xterm/PTY survive the reorder; honor the `lock > shift-pan > ctrl-zoom > raise > normal-interact` precedence (gate raise behind `e.button === 0 && !e.shiftKey && !e.ctrlKey`).
- **Ask first:** persisting node order across sessions (rejected per D-Q1 — would require a `PersistedLayout` version bump and a node-order field, outside the "node edits aren't persisted" policy); switching from reinsert-order to an explicit numeric `z` field (rejected per D-Q1); any change to `TerminalPane`/`CanvasView` *rendering* beyond adding the wrapper `onPointerDown` and the `startDrag` raise dispatch; coupling raise to a cross-window "focused node" concept (rejected per D-Q3).
- **Never:** introduce a CSS `z-index` on nodes that could escape the world container and cover the `AppBar`; add an animation/tween dependency; `stopPropagation` on the node wrapper in a way that breaks the pan gate (`useCamera.ts:37`) or the cross-window node-drag hand-off; raise on every keystroke (raise only on pointerdown, and skip when already on top); persist node order behind the user's back.

> Cross-references to the as-built engine (physical-px world, single-source-of-truth `CanvasStore`, the click-through overlay contract) are to **SPEC.md (as-built foundation)**, summarized under this draft's "Inherited foundation."

### Deferred (fast-follows)

- None — this work-stream defers no real follow-up work.

---

## Feature 5: Bottom-corner minimap: infinite canvas + faint display bounds + terminal markers

> Status: **Ready to implement.** New overlay component (`renderer/canvas/Minimap.tsx`) + one new pure geometry helper (`fitWorldRects` in `shared/geometry.ts`). No changes to the source-of-truth shape (`CanvasState`/`Scene`/`CanvasAction`) and no changes to `TerminalPane`/node rendering. Grounded directly in the cited source files; SPEC.md (as-built foundation) remains authoritative for the multi-monitor engine, physical-px world model, and persistence.

### Objective

Give each window a small, always-on overview map in the bottom-right corner — the "you-are-here" minimap every infinite-canvas app has — so the user can see where terminals sit on the otherwise-boundless plane, where their physical monitors fall, and what region they are currently looking at, all at a glance.

**User story:** *As Blake, panned far out on a canvas with several `claude` sessions scattered across the plane, I want a little frosted map in the corner showing every terminal as a marker, the faint outlines of my monitors, and a bright box for what I'm looking at right now — so I never lose a terminal and can read the shape of my workspace without zooming out.*

In scope: a read-only overview that draws (a) faint display-bounds outlines for every monitor on this window's canvas, (b) one tinted marker per terminal node, and (c) the current-viewport rectangle for **this** window drawn bright. Out of scope for v1: any camera writes (display-only — see Decisions).

### Decisions

- **F5-D1 (display-only in v1).** The minimap is a read-only overview. It dispatches **no** `setCamera` and writes nothing to the store. Click-to-recenter is a listed fast-follow, not v1.
- **F5-D2 (placement, size, style).** Fixed in the **bottom-right** corner, **~180×120 px**. It is a **frosted glass panel matching the AppBar**: `color.barFill` + backdrop blur via the new glass primitive (`glassPanel()` / `GLASS_CSS` from `src/renderer/styles/glass.ts`, Feature 1). Terminal markers are tinted by this canvas's `channelHue` (`theme.ts`). It mounts as a **sibling of `CanvasView`/`AppBar` in `main.tsx`**; the container is `pointerEvents:'none'` with the map box opting back in (`pointerEvents:'auto'`) per the established overlay pattern.
- **F5-D3 (viewport rect = this window).** The bright current-viewport rectangle is **this window's** visible world region (computed from its live `camera` + `physicalOffset` + `scaleFactor` + inner size). Sibling monitors on the same canvas are shown only as **faint display-bounds outlines** — not as additional bright viewport rects.
- **F5-D4 (frame = content UNION viewport).** The map frame fits the union of every node rect, every monitor rect on this canvas, **and** the current-viewport rect — so "you-are-here" is always visible, even when panned into empty space far from any node or display.
- **F5-D5 (always visible).** No collapse/auto-hide state. The map is persistent whenever the window has an assigned canvas (no new persisted-layout fields, no `VERSION` bump).
- **F5-D6 (physical world frame — CRITICAL).** Node markers and display outlines are placed in the **physical-px world frame** via `monitorWorldOffset` (per `groupByCanvas`/`GroupedMonitor.worldOffset`), **not** via `layoutMonitors` (`geometry.ts:208`), which consumes **DIP** `bounds`. Nodes are physical-px world coords; the two frames differ by `scaleFactor` per monitor and by the bezel-aware world offset, so reusing the DIP layout would drift markers from outlines on any mixed-DPI or multi-monitor rig. Fit math is memoized on `[nodes, this-canvas monitors, mapBox]`; only the 4-number viewport rect recomputes per pan/zoom frame.

### Behavior & UX

- **Placement.** A fixed overlay mounted as a sibling of `CanvasView`/`AppBar` in `main.tsx` (same overlay layer as `AppBar`). Bottom-right, ~180×120 px. The container is `pointerEvents:'none'`; only the map box opts back in (`pointerEvents:'auto'`), mirroring `AppBar.tsx:138` / `styles.strip`+`styles.pills` (`AppBar.tsx:162,192`). Bottom-corner placement avoids any collision with the AppBar (top, `BAR_H = 36`, `theme.ts`).
- **Style.** Frosted glass panel: `color.barFill` fill + backdrop blur via `glassPanel()` (Feature 1's `src/renderer/styles/glass.ts`), so the chrome reads consistently with the AppBar. Per the perf invariant, glass is applied to the small fixed panel only — never to per-node markers, the world container, or any element whose cost scales with on-screen terminals.
- **What it draws, in one shared "map frame":** the map fits the union of (a) every node rect on this canvas, (b) every monitor rect on this canvas, and (c) the current-viewport rect (F5-D4), all projected into the physical-px world frame, then scaled by a single uniform factor to fit the map box.
  - **Faint display bounds:** one rect per monitor on this canvas at world rect `[worldOffset.x, worldOffset.x + bounds.width × scaleFactor] × [worldOffset.y, worldOffset.y + bounds.height × scaleFactor]`, drawn at low opacity (F5-D6 physical frame).
  - **Terminal markers:** one small marker per node at its world rect `(n.x, n.y, n.width, n.height)`, tinted with this canvas's `channelHue` (`theme.ts`). Markers derive from `view.nodes` (`canvas.ts:173`).
  - **Current-viewport rectangle:** a brighter rect showing the world region **this window** currently shows (F5-D3), recomputed from `camera` + `physicalOffset` + `scaleFactor` + window inner size, so it tracks live on pan/zoom.
- **Per-window content.** The map shows **this window's canvas** only (`view = viewForDisplay(scene, displayId)`, `CanvasView.tsx:32`), consistent with everything else the window renders. A window on an unassigned display (`view == null`) renders nothing.
- **Live update.** Re-renders from the Zustand `scene` mirror (`store.ts`), the same single subscription `CanvasView` uses. Fit math is memoized on `[nodes, this-canvas monitors, mapBox]`; only the viewport rectangle recomputes per pan/zoom frame (cheap: 4 numbers).
- **Interaction.** Display-only (F5-D1): the map renders no click handler and dispatches no camera write in v1.
- **Precedence.** The minimap consumes no canvas pointer gestures, so it does not participate in the shared modifier-precedence policy (`lock > shift-pan > ctrl-zoom > raise > normal-interact`). Its opt-in pointer region is the small map box only; the click-through canvas underneath stays fully usable for pan/spawn/raise.
- **Reduced motion / a11y.** Purely visual; `aria-hidden` like the AppBar monitor strip (`AppBar.tsx:50`), since it duplicates spatial info already on screen. No animation, so `prefers-reduced-motion` is automatically satisfied.

### Implementation approach (sequence)

1. **Add one pure geometry helper** in `src/shared/geometry.ts` (keep it pure/Electron-free, the module's contract). Reusing `layoutMonitors` (`geometry.ts:208`) directly is **wrong** (F5-D6): it scales **DIP** `bounds`, but nodes are **physical-px world** coords. Instead add `fitWorldRects`:
   ```ts
   // Fit a set of world-space rects (PHYSICAL px) into a preview box, preserving
   // aspect + relative layout. Same shape/role as layoutMonitors but for WORLD rects.
   export type WorldRect = { id: string; x: number; y: number; width: number; height: number };
   export const fitWorldRects = (
     rects: WorldRect[], box: { width: number; height: number }, pad = 6,
   ): { scale: number; project: (r: WorldRect) => MappedRect } => { … }
   ```
   It computes the world bbox over all input rects, a single uniform `scale = min((box-2pad)/spanW, (box-2pad)/spanH)`, and a centering offset — identical math to `layoutMonitors` (`geometry.ts:213-229`) but over arbitrary world rects — returning a reusable `project` closure so display rects, node rects, and the viewport rect all share ONE scale/offset (the load-bearing requirement). Mirror its empty-input and `|| 1` zero-span guards (`geometry.ts:213,218-219`).

2. **Derive this window's monitor world-rects in the physical frame (F5-D6).** Build display rects from the same `groupByCanvas` output the renderer already trusts: `viewForDisplay` resolves the window's `canvasId`/`camera`/`physicalOffset` (`canvas.ts:152-175`); for the monitors on the same canvas, call `groupByCanvas(inputs, scene.bezelPx)` (`geometry.ts:285`, same `inputs` mapping as `canvas.ts:156-163`) and read each `GroupedMonitor.worldOffset` (`monitorWorldOffset`, `geometry.ts:247-253`). Each monitor's world rect = `{ x: worldOffset.x, y: worldOffset.y, width: bounds.width × scaleFactor, height: bounds.height × scaleFactor }`. This matches `worldContainerTransform`'s `÷ scaleFactor` contract — never `layoutMonitors`' DIP scaling.

3. **Compute the current-viewport rectangle** from the live transform (F5-D3). Map this window's screen corners (0,0) and (innerW, innerH) to world via `screenToWorldPoint` (`geometry.ts:188`, already imported in `CanvasView`) to get the visible world rect; project it through the shared `project`. Include it in the union passed to `fitWorldRects` (F5-D4) so it is always within the frame.

4. **Build the pure Scene→rects selector** that turns a `Scene` + `displayId` into `{ monitorRects, nodeRects, canvasId }` (or null for an unassigned display). Keep it a pure function in `shared/canvas.ts`/`shared/geometry.ts` so it unit-tests without React, reusing the renderer-trusted helpers from steps 2-3. The viewport rect is layered on at render time (it depends on live `innerW/innerH`).

5. **Create `src/renderer/canvas/Minimap.tsx`** — a small functional component (`< 100 lines`, named export). Props: `{ displayId: string }`, identical to `CanvasView`/`AppBar`. Inline `CSSProperties` + a `<style>` block, matching the no-CSS-files convention (`AppBar.tsx:120-126`, `theme.ts`); fill via `glassPanel()` (Feature 1) and `color.barFill`. Use `color`, `channelHue`, `font` tokens from `theme.ts` — no new palette entries. Memoize the fit on `[nodes, this-canvas monitors, mapBox]`; recompute only the viewport rect per frame.

6. **Mount it** in `main.tsx` as the third overlay sibling:
   ```tsx
   <CanvasView displayId={displayId ?? ''} />
   <AppBar displayId={displayId ?? ''} />
   <Minimap displayId={displayId ?? ''} />
   ```

### Acceptance criteria (numbered, testable)

1. **F5-AC1 — One shared frame.** Given a canvas with ≥1 node and ≥1 monitor, `fitWorldRects` returns a single `scale` and `project` such that a node at world `(x,y)` and a monitor outline at the same world point land at the *same* map px (no per-rect scale divergence). Asserted **absolutely** on a mixed-DPI 2-monitor rig (e.g. A 1920@100% + M 1536-DIP@125%), since a round-trip alone can hide a wrong-but-invertible scale (lessons #1).
2. **F5-AC2 — Physical-frame placement, not DIP (F5-D6).** On the A+M mixed-DPI rig (`canvas-view.test.ts`), monitor M's outline left edge maps to the projection of world x = 1920 (A's true physical width), **not** 1536 (its DIP width).
3. **F5-AC3 — Per-canvas scoping.** With two monitors on different canvases, the map for window A shows only `main`'s nodes/monitors; a window on `other` shows none of A's (parallels `canvas-view.test.ts`).
4. **F5-AC4 — Live viewport rect tracks camera (F5-D3).** Dispatching `setCamera` with a new `zoom`/`pan` changes the projected current-viewport rectangle's position/size on the next render (e2e: zoom in → viewport rect shrinks).
5. **F5-AC5 — Markers ↔ nodes 1:1.** Adding a node (`addNode`) adds exactly one marker; removing it (`removeNode`) removes exactly one; moving it (`moveNode`) moves its marker. Marker count === `view.nodes.length`; markers are tinted by `channelHue`.
6. **F5-AC6 — Frame includes the viewport (F5-D4).** When the camera is panned into empty space far from every node and display, the current-viewport rect is still fully within the map box (the union fit keeps "you-are-here" visible).
7. **F5-AC7 — Overlay is click-through except the map (F5-D1/F5-D2).** The minimap container has `pointerEvents:'none'`; an empty-canvas double-click whose screen point is *outside* the map box still spawns a terminal (canvas underneath stays usable, parallel to the `AppBar` invariant). The map box itself dispatches no `setCamera` in v1.
8. **F5-AC8 — Unassigned display.** When `viewForDisplay` returns null, the component renders nothing (no crash, no empty box).
9. **F5-AC9 — Glass + always-visible (F5-D2/F5-D5).** The map box has a non-zero `backdrop-filter` blur and a `color.barFill`-derived translucent fill (computed-style/e2e check), is anchored bottom-right, and has no collapse control; it is present whenever the display is assigned.

### Testing strategy

**Vitest (unit) — primary, on the pure helpers:**
- New `tests/unit/geometry.test.ts` block `describe('fitWorldRects')` (mirroring `layoutMonitors`' block in `geometry.test.ts`):
  - empty input → degenerate/empty result (guard parity);
  - single rect centered, aspect preserved;
  - **mixed-size world rects share ONE scale** (F5-AC1) — assert two rects' projected positions use the identical `scale`;
  - **physical-frame correctness (F5-AC2):** feed A `{x:0,w:1920}` + M `{x:1920,w:1920}` (M's *physical* width) and assert the outline edges and a node at world x=1920 coincide;
  - **viewport-in-frame (F5-AC6):** include a viewport rect far from all node/monitor rects and assert it projects fully inside `box` after the fit;
  - zero-span (all rects identical point) doesn't divide by zero (`|| 1` parity).
  - Per the project's coordinate-space discipline, every case asserts an **absolute** result with `scaleFactor ∈ {1, 1.25}` and a non-zero `physicalOffset` (a round-trip alone is insufficient; lessons #1).
- New `tests/unit/minimap.test.ts` (or extend `canvas-view.test.ts`) for the **pure Scene→rects selector** — reuse `baseScene()` from `canvas-view.test.ts`: per-canvas scoping (F5-AC3), marker/node parity across `addNode`/`moveNode`/`removeNode` (F5-AC5), null view (F5-AC8). The selector is a pure function so it tests without React.

**Playwright (e2e) — new `tests/e2e/minimap.spec.ts`:**
- Extend the existing `__diag`/`__canvasState` seams (`CanvasView.tsx:158-167`, `tests/e2e/dpi-alignment.spec.ts`) rather than inventing UI probing:
  - minimap element present once a display is assigned; absent/empty before assignment (F5-AC8);
  - one marker per node after spawning N terminals (double-click N times); count tracks `__canvasState().nodes` (F5-AC5);
  - dispatch a zoom (wheel) → the viewport-rect element's projected size changes (F5-AC4);
  - empty-canvas double-click *outside* the map box still spawns (F5-AC7);
  - computed style on the map box shows a non-empty `backdropFilter`/`webkitBackdropFilter` and bottom-right anchoring (F5-AC9).

### Boundaries

**Always:**
- Keep `fitWorldRects` and the Scene→rects selector **pure and Electron-free** in `shared/geometry.ts` / `shared/canvas.ts`, unit-tested with absolute assertions.
- Place node markers and display outlines via the **physical world frame** (`monitorWorldOffset` + `bounds × scaleFactor`), never via `layoutMonitors`' DIP scaling (F5-D6).
- Use existing design tokens (`theme.ts`), the `glassPanel()` primitive (Feature 1), and the established overlay `pointerEvents` opt-in pattern.
- Memoize fit math on `[nodes, this-canvas monitors, mapBox]`; recompute only the 4-number viewport rect per frame.
- Run typecheck + lint + unit tests before commit.

**Ask-first:**
- Adding any new `theme.ts` token, or any persistence of minimap state — would touch the persisted-layout format / `VERSION`.
- Promoting the minimap to a camera-writing control (click-to-recenter) — that is the deferred fast-follow and re-introduces a `setCamera` write path.

**Never:**
- Add a new `CanvasAction` or change `Scene`/`CanvasState` shape for the minimap (it is a pure projection of existing state).
- Modify `TerminalPane`/node rendering or the world-container transform.
- Apply glass / `backdrop-filter` to per-node markers, the world container, or any element whose cost scales with on-screen terminals — glass stays on the small fixed panel only.
- Introduce an animation/tween library or a CSS file (none exist; convention is inline + `<style>` blocks).
- Make the overlay container capture pointer events outside the map box (would break canvas pan/spawn/raise).

### Deferred (fast-follows)

- **Minimap click-to-recenter** (F5-D1 deferral): map a clicked map point back to a world point and dispatch `setCamera` (the existing `useCamera.ts`/`store.ts` write path) to recenter the camera. Additive over the display-only v1; re-introduces a camera write path and must respect the shared precedence policy.

---

## Feature 6: Toggle: lock view to a fixed "default desktop" vs infinite canvas

> Work-stream scope: a single shell-bar toggle plus the highest-precedence pointer gate. It adds one boolean to `Scene` and gates every viewport-mutation entry point. It does NOT touch `TerminalPane`, pty IPC, xterm wiring, the `CanvasAction` union, or `applyCanvasAction`. Per the shared precedence policy, **lock is the master gate** — it wins ahead of shift-pan / ctrl-zoom / raise / normal-interact.

### Objective

Add a single small toggle in the shell bar that switches the workspace between two modes:
- **Unlocked (default):** today's infinite canvas — pan, zoom, spawn, drag all work.
- **Locked ("default desktop"):** the view is frozen at a fixed camera. The user can still type into terminals, but the canvas cannot pan, zoom, spawn, or be rearranged — it behaves like a normal, static desktop.

**User story:** *As a Mosaic user, I want a small toggle that locks the app to a fixed default desktop so it behaves like a normal (non-canvas) desktop, and untoggling returns me to the infinite canvas — so I can stop accidentally panning/zooming when I just want to work in the terminals in front of me.*

This feature follows the `entered` flag precedent EXACTLY: a new boolean on `Scene`, a dedicated setter on `CanvasStore`, a new IPC channel, a preload bridge method, a `MosaicApi` type entry, and a renderer affordance. No new variant on `applyCanvasAction` — the lock is session/view chrome (like `entered` and `drag`), not canvas-document state.

### Decisions

These resolve the load-bearing questions for this work-stream; they are baked into Behavior, Implementation, and Acceptance below.

- **D1 — Camera on lock/unlock (non-destructive snapshot/restore).** On lock, snap the window's camera to `DEFAULT_CAMERA` (`{panX:0, panY:0, zoom:1}`, SPEC.md as-built foundation `shared/canvas.ts`) so the world origin sits at the monitor's top-left and content renders 1:1. On unlock, restore the exact camera the user had immediately before locking. The user never loses their place.
- **D2 — Global single boolean.** The lock is ONE global boolean on `Scene`, mirroring the `entered` flag at every layer (Scene field + getter + `setLocked` setter + broadcast + IPC channel + preload bridge + `MosaicApi` type). Toggling locks/unlocks every monitor's window together, exactly as `setEntered` already returns every window to setup at once.
- **D3 — Snapshot the pre-lock camera RENDERER-side.** The pre-lock camera is captured in the renderer (snapshot the live camera, then dispatch `DEFAULT_CAMERA`; on unlock dispatch the snapshot). `CanvasStore.setLocked` stays a trivial bool flip with no camera bookkeeping — the main store remains a pure mirror of one boolean.
- **D4 — Session-only.** Lock state resets to unlocked on relaunch. No `PersistedLayout` change, no `VERSION` bump. (See Deferred for persisting it later.)
- **D5 — Lock gates EVERY entry point, not just `useCamera`.** Pan and zoom (via `useCamera`'s `stateRef` early-return), double-click spawn and node drag (`CanvasView`), and any future F2/F3/F4 gesture and minimap click-to-recenter must each consult `locked` first and bail. Lock is the top of the shared precedence policy (`lock > shift-pan > ctrl-zoom > raise > normal-interact`).

### Behavior & UX

1. A small toggle lives in `AppBar.tsx` (right cluster, near the `canvas` picker; `pointerEvents:'auto'`). Off = infinite canvas (default). On = locked desktop. It renders a lock glyph + a `lock` mono micro-label, with `role="button"` and `aria-pressed` reflecting the live `scene.locked` value. Active state uses `color.accent`, consistent with the existing chip "active" styling.
2. Toggling is **global** (D2): the change broadcasts to every window so all monitors lock/unlock together — mirroring `setEntered`, which the codebase already treats as an all-windows switch.
3. When **locked**, ALL viewport mutations are suppressed. Lock is the highest-priority gate (D5), checked before shift-pan / ctrl-zoom / raise / normal-interact:
   - **Pan** (drag empty canvas / middle-mouse): `useCamera.ts` `onPointerDown` early-returns.
   - **Zoom** (wheel): `useCamera.ts` `onWheel` early-returns.
   - **Spawn** (double-click empty canvas): `CanvasView.tsx` `onDoubleClick` early-returns.
   - **Node drag** (header pointerdown): `CanvasView.tsx` `startDrag` early-returns.
   - **Future gestures** (ctrl-zoom F2, shift-pan F3, raise F4) and **minimap click-to-recenter** (F5) must each check `locked` first and bail. None of these handlers exist in the renderer today, so there is nothing more to gate now; when they land they MUST consult the same `locked` flag.
4. On entering locked mode, the camera snaps to the **default desktop** position `DEFAULT_CAMERA` (D1/D3): the renderer snapshots the current camera, then dispatches `DEFAULT_CAMERA` via the existing `setCamera` path. On unlock, the renderer dispatches the snapshot to restore the pre-lock camera. The snapshot is held renderer-side; `CanvasStore.setLocked` only flips the boolean.
5. When **locked**, terminals remain fully interactive: keystrokes flow to PTYs unchanged. We do NOT touch `TerminalPane` or any pty IPC. Because xterm already swallows pointer events over terminal bodies, typing/clicking inside a terminal is unaffected by the gates above (those gates live on the viewport element and the node header only).
6. The viewport `cursor` becomes `'default'` when locked (it is `'grab'` when unlocked, `CanvasView.tsx`), so the affordance reads as "static desktop."
7. The toggle only appears in the workspace. `main.tsx` already renders `LaunchScreen` when `!entered`, so the `AppBar` (and thus the toggle) only mounts in the workspace — no extra work for the launch-screen case.

### Implementation approach (cite real files + sequence)

The new flag mirrors `entered` at every layer. Order chosen so each step compiles against the previous. File references below are to the as-built sources; the multi-monitor engine, PTY lifecycle, and persistence they sit on are governed by **SPEC.md (as-built foundation)**.

1. **Shared scene shape — `src/shared/canvas.ts`:**
   - Add `locked: boolean` to `Scene` (after `entered`), documented like `entered`.
   - Add `locked: false` to `createScene()`.
   - Do NOT add a `CanvasAction` variant — `locked` is view chrome, set via a dedicated store method exactly like `entered`/`drag`, never via `applyCanvasAction`.

2. **IPC contract — `src/shared/types.ts`:**
   - Add `SetLocked: 'canvas:set-locked'` to `CanvasChannel`, with a doc-comment matching `SetEntered`'s.
   - Add `setLocked: (locked: boolean) => void;` to `MosaicApi.canvas`.

3. **Main store — `src/main/canvas-store.ts`:**
   - Add `#locked: boolean` field + constructor param `locked = false` (mirror `#entered`).
   - Include `locked: this.#locked` in the `scene` getter.
   - Add `setLocked(locked: boolean)` with the same no-op dedup + `broadcast()` as `setEntered`. Per D3, no camera snapshot/restore lives here — the setter is a trivial bool flip; the store stays a pure mirror of one boolean.

4. **Main IPC wiring — `src/main/ipc.ts`:**
   - In `registerCanvasIpc`, add `ipcMain.on(CanvasChannel.SetLocked, (_e, locked: boolean) => store.setLocked(locked));` next to the `SetEntered` handler.

5. **Preload bridge — `src/preload/api.ts`:**
   - Add `setLocked: (locked) => t.send(CanvasChannel.SetLocked, locked),` to the `canvas` object, beside `setEntered`.

6. **Renderer gates — the enforcement (every entry point, D5):**
   - **`src/renderer/canvas/useCamera.ts`:** thread `locked` into the hook through its existing `stateRef` (so native listeners never rebind), then early-return in `onPointerDown` (after the `!canvasId` guard) and in `onWheel` (after the `!canvasId` guard). This is the single choke point for pan + zoom and the recommended host for the shared precedence order.
   - **`src/renderer/canvas/CanvasView.tsx`:** read `locked = scene.locked`; pass it to `useCamera`; early-return in `onDoubleClick` (spawn) and `startDrag` (node drag); set the `viewport` `cursor` to `'default'` when locked. The drag listeners are only armed once `myDragNodeId` is set (which only happens via `startDrag`), so gating `startDrag` is sufficient — those listeners need no change.
   - **Future gestures / minimap:** F2/F3/F4 pointer handlers and the F5 minimap click-to-recenter do not exist in the renderer yet (input is ad hoc in `useCamera.ts` and `CanvasView.tsx` only). Do NOT invent them here. When they land, each must check `locked` first per the precedence policy.

7. **Camera snapshot/restore — renderer-side (D1/D3), in `CanvasView.tsx` (or the AppBar toggle handler that owns the camera):**
   - Keep a renderer-held `preLockCamera` snapshot. On the `locked` transition `false → true`, snapshot the live camera, then dispatch `setCamera` with `DEFAULT_CAMERA` for this window's `canvasId`. On `true → false`, dispatch `setCamera` with the snapshot (falling back to a no-op if none exists). This uses the existing `setCamera` action / `dispatchCanvas` path — one source of truth — and keeps `setLocked` a pure bool flip.

8. **Toggle affordance — `src/renderer/shell/AppBar.tsx`:**
   - Read `locked = useCanvasStore((s) => s.scene.locked)`.
   - Add a `<button className="mosaic-chip">` (reusing the existing chip styles + hover/focus CSS) in the right cluster: `onClick={() => window.mosaic.canvas.setLocked(!locked)}`, `aria-pressed={locked}`, `role="button"`, lock glyph + `lock` micro-label, `color.accent` for the active state. Reuse existing `theme.ts` tokens; do not add a new token unless a real new color is required.

9. **Renderer read of the flag:** `useCanvasStore((s) => s.scene.locked)` works immediately — `store.ts` already mirrors the whole `Scene` over IPC, so no store change is needed.

**Suggested commit sequence:** (a) shared `Scene` + `createScene` + IPC types; (b) main store setter + IPC handler + preload bridge; (c) renderer gates in `useCamera`/`CanvasView` + cursor; (d) renderer snapshot/restore; (e) AppBar toggle; (f) unit + e2e.

### Acceptance criteria (numbered, testable)

1. `createScene()` returns an object with `locked === false`.
2. `CanvasStore.setLocked(true)` flips `scene.locked` to `true` and calls the broadcast sink exactly once; `setLocked(false)` on an already-unlocked store calls the sink zero times (no-op dedup, identical to `setEntered`).
3. The `CanvasStore` constructor's `locked` argument is reflected in `scene.locked`.
4. `createMosaicApi(...).canvas.setLocked(true)` sends `CanvasChannel.SetLocked` with payload `true` over the transport.
5. `registerCanvasIpc` wires `CanvasChannel.SetLocked` so an incoming `true` calls `store.setLocked(true)`.
6. When `scene.locked === true`, dragging empty canvas dispatches **no** `setCamera` action (pan suppressed).
7. When `scene.locked === true`, a wheel event over the canvas dispatches **no** `setCamera` action (zoom suppressed).
8. When `scene.locked === true`, double-clicking empty canvas dispatches **no** `addNode` action (spawn suppressed).
9. When `scene.locked === true`, pointer-down on a node header does **not** start a drag and dispatches **no** `setDrag`/`moveNode`.
10. When `scene.locked === true`, typing into a focused terminal still sends `pty:input` (terminals remain fully usable).
11. Toggling the AppBar lock button calls `window.mosaic.canvas.setLocked` with the negation of the current `locked`, and `aria-pressed` reflects the live state.
12. The lock state is global: a `setLocked` on one window's store broadcasts and updates `scene.locked` in every window's mirror.
13. Unlocking restores pan/zoom/spawn/drag (the inverse of criteria 6–9): after unlock, a wheel changes the camera zoom again.
14. Entering locked mode snaps the window's camera to `DEFAULT_CAMERA` (`{panX:0, panY:0, zoom:1}`); unlocking restores the exact pre-lock camera (snapshot/restore, D1/D3).
15. The viewport `cursor` is `'default'` while locked and `'grab'` while unlocked.

### Testing strategy

**Vitest unit:**
- `tests/unit/canvas-store.test.ts` (extend the existing `broadcast gating` describe, mirroring the `setEntered`/`setDrag` cases):
  - `setLocked(true)` broadcasts once and `scene.locked === true`.
  - `setLocked(false)` on a fresh (unlocked) store does not broadcast (no-op dedup).
  - constructor `locked` arg is reflected in `scene.locked`.
- `tests/unit/preload-api.test.ts` (extend the `maps canvas commands` test):
  - `api.canvas.setLocked(true)` → `transport.send` called with `(CanvasChannel.SetLocked, true)`.
- `tests/unit/canvas-gates.test.ts` (new, pure-logic): assert the precedence `lock > shift-pan > ctrl-zoom > raise > normal-interact` and the locked-bails behavior. If a pure gate predicate is extracted (e.g. `shouldPan/shouldZoom/shouldSpawn/shouldDrag(locked, …)`, mirroring the `shared/launch.ts` precedent of pulling policy into a pure tested function), test it directly; otherwise assert via the store that no action is dispatched when locked.
- `tests/unit/createScene` coverage: `createScene()` defaults `locked` to `false` (criterion 1).

**Playwright e2e — `tests/e2e/view-lock.spec.ts`** (following `dpi-alignment.spec.ts`'s harness: launch via `_electron`, enter the workspace via the Enter button, use the `__canvasState`/`__diag` seams):
- Enter workspace, read camera via `__diag`, click the lock toggle, then assert: (a) wheel over the canvas leaves `__diag().camera` unchanged; (b) drag empty canvas leaves the camera unchanged; (c) double-click empty canvas leaves `__canvasState().nodes` count unchanged; (d) a node-header drag leaves the node `x/y` unchanged.
- Snapshot/restore (criterion 14): record the camera, pan/zoom, lock (assert camera == `DEFAULT_CAMERA`), unlock (assert camera == the pre-lock value).
- Reversibility (criterion 13): unlock and assert a wheel now changes `__diag().camera.zoom`.
- Multi-window (reuse the 3-fake-display rig): toggle lock in one window and assert locked-driven suppression in another window (global broadcast, criterion 12).
- Terminal-still-typeable (criterion 10): with lock on, focus a `TerminalPane`, type, and assert the `__terminals[id]()` buffer reflects the input (existing terminal e2e seam).

### Boundaries

**Always:**
- Mirror the `entered` flag pattern at every layer (Scene field + `createScene` default + store setter with dedup + IPC channel + preload method + `MosaicApi` type + renderer read).
- Gate EVERY current viewport-mutation entry point: pan (`useCamera onPointerDown`), zoom (`useCamera onWheel`), spawn (`CanvasView onDoubleClick`), node drag (`CanvasView startDrag`).
- Keep `lock` as the top of the shared precedence policy (`lock > shift-pan > ctrl-zoom > raise > normal-interact`) — every sibling feature's pointerdown handler must check `locked` first.
- Keep camera snapshot/restore renderer-side and dispatch it through the existing `setCamera` action so `setLocked` stays a trivial bool flip.
- Keep `applyCanvasAction` and the `CanvasAction` union unchanged (lock is chrome, not document state).
- Run typecheck + lint + unit + the `view-lock` e2e before commit.

**Ask-first:**
- Persisting the lock across sessions (requires a `PersistedLayout` `VERSION` bump) — session-only is the chosen default (D4).
- Per-canvas lock scope — global is the chosen default (D2).
- Any change to single-monitor "non-spanning" behavior when locked (a deep change; out of scope).
- Introducing a central keybinding registry to host the precedence order (a cross-cutting refactor, not in scope for this feature).

**Never:**
- Modify `TerminalPane.tsx`, pty IPC, or xterm wiring — terminals must stay fully typeable when locked.
- Block PTY input/output or keyboard events on the locked flag.
- Add z-index / raise behavior here (that is the separate click-to-raise work-stream; this feature only adds the highest-precedence gate they all share).
- Invent F2/F3/F4/minimap handlers — none exist today; do not add keybindings under cover of this feature.
- Dispatch `setLocked` per frame or couple it to per-frame camera writes (it broadcasts a full `Scene` to N windows; one flip per toggle only).

### Deferred (fast-follows)

- Persist the lock state across sessions (add `locked?: boolean` to `PersistedLayout`, bump `VERSION`, tolerate it in `loadLayout`, write it in `saveLayout`, seed it into the `CanvasStore` constructor, persist on toggle) — currently session-only per D4.

---

## Feature 7: Double-click "Add to canvas" menu

> Work-stream scope: the small floating "Add to canvas" picker only — opening it on a double-click of empty canvas, clamping it inside the viewport, rendering its one `Terminal` item, dismissing it, and spawning a node from the frozen double-click world point. It REPLACES the immediate spawn in `CanvasView.tsx:59-68` but keeps the trigger (double-click empty canvas). It does NOT touch window/node chrome (the node frame, header, traffic lights, welcome card, input row, resize handle — all illustrative-only in the mockup; Mosaic's real `CanvasView` node + `TerminalPane` govern), the zoom toolbar, the hint pill, the grid/world transform, or the drag overlay. It adds NO new IPC channel, NO `CanvasAction`, and NO `Scene` field — menu state is window-local React state; the spawn reuses the existing `addNode` dispatch.

### Objective

**User story:** *As Blake, double-clicking empty space on the canvas, I want a small menu to appear under my cursor offering "Terminal" rather than a window spawning instantly — so spawning is a deliberate, discoverable choice that can grow to other node types, while the new terminal still lands exactly where I clicked.*

Replace the current instant double-click spawn with a small screen-space "Add to canvas" picker anchored at the cursor. Double-clicking empty canvas opens the menu and FREEZES the world point computed at that moment; choosing `Terminal` dispatches the existing `addNode` at the frozen point and closes the menu. The menu is transient chrome — it is never scaled by zoom, never crosses windows, and never participates in node z-ordering. Scope is the menu component + its open/clamp/dismiss/spawn wiring only; no changes to `TerminalPane`, the node data model, the camera, or persistence.

### Decisions

These are settled and baked into Behavior / Implementation / Acceptance below. They are not open for re-litigation at implementation time.

- **F7-D1 — The menu fully replaces the direct double-click spawn.** Today `onDoubleClick` (`CanvasView.tsx:59-68`) computes the world point via `clientToWorld` and immediately dispatches `addNode` with a fresh `crypto.randomUUID()` and `NODE_W=800`/`NODE_H=480`. After this feature, `onDoubleClick` opens the menu instead; the `addNode` dispatch (and the id/size choice) moves into the menu item's spawn handler. The trigger is unchanged (double-click on empty canvas). This is the ONLY user-initiated spawn entry point in the renderer (grep confirms `addNode` is dispatched only here), so all spawns route through the menu after this lands.
- **F7-D2 — Two distinct coordinate results; never conflate them.** (1) The MENU ANCHOR is viewport-relative CSS px (where the `position:absolute` panel renders) — plain CSS, NO `scaleFactor`/`physicalOffset`, because the menu is chrome. (2) The SPAWN POINT is world (physical) px from the REAL DPI-aware `screenToWorldPoint` (`geometry.ts:188-196`), already wrapped by `CanvasView`'s `clientToWorld` (`CanvasView.tsx:51-57`). The mockup's naive `screenToCanvas` (no `* scaleFactor`, no `+ physicalOffset`) is WRONG for Mosaic and is rejected — it silently works only at `zoom=1, scaleFactor=1, offset=0` and misplaces nodes on a high-DPI or non-anchor monitor (Cross-Cutting §4; lessons #1).
- **F7-D3 — Spawn point is frozen at the double-click moment, not recomputed at click time.** The world point is captured into menu state on open. It must NOT be recomputed when the `Terminal` item is clicked: the camera may pan between open and pick (a press on empty canvas dismisses-and-pans), and the item click lands on the menu element, not the canvas — recomputing would use the wrong element/camera.
- **F7-D4 — Title-bar-under-cursor spawn offset, derived from the real node geometry.** The node is placed so its draggable HEADER lands under the cursor, not its top-left corner — the better drag affordance from the mockup. The offset is computed in WORLD px from Mosaic's real header height (`HEADER_H=26`, `CanvasView.tsx:18`), NOT copied from the mockup's literal `-40/-18` (which were derived from a different 37px title bar). `y` shifts up by ~half the header (`HEADER_H/2 ≈ 13` world px) so the header row centers on the cursor; `x` shifts left by a small inset into the header's grab zone (~`HEADER_H` world px). This is independent of zoom because it is applied in world space.
- **F7-D5 — The menu is a glass card consuming the Feature-1 primitive, with a no-blur fallback.** The panel is a frosted-glass surface (it floats over the dark void — exactly the surface class Feature 1 frosts). It must consume Feature 1's `glassPanel()` / `GLASS_CSS` once that lands. Until Feature 1 ships, style it with the same inline glass the `AppBar` uses today (`color.barFill` + `backdropFilter: blur(12px)`, `AppBar.tsx:145-147`) plus the `@supports not (backdrop-filter: …)` opaque-`barFill` fallback (F1-9) so labels never become unreadable. All colors/fonts come from `theme.ts` tokens — NO hardcoded mockup `T` hex values. Hover stays a static background transition; NO scale/elasticity (Feature 1 D5).
- **F7-D6 — New node is highest by Feature-4 insertion order; no numeric z on the menu or node.** A freshly added node is appended last in the `nodes` Record, so it paints on top under Feature 4's order (`Object.values` insertion order = DOM order = paint order; SPEC :716-717) — "highest z" needs no z-index on the node. The menu itself is positioned chrome at `zIndex: 20` (above nodes, below the AppBar's 30); it does NOT copy the mockup's `z-index:99999` (that would cover the `AppBar`, violating the chrome-always-on-top contract, SPEC :219, :783).
- **F7-D7 — Dismiss via the single capture-aware pointer choke point, never blocking pan.** Empty-canvas dismissal is wired as a side effect at the TOP of `useCamera.ts` `onPointerDown` (the one place empty-canvas mousedown is handled, `useCamera.ts:32-37`), BEFORE the pan gate at `:37`, then falls through — so a left press on empty canvas dismisses the menu AND still starts a pan. A `closest('[data-ui]')` guard skips dismissal when the press is inside the menu. Escape also dismisses (a `keydown` listener). This aligns with Cross-Cutting §2's single capture-phase gate so Features 2/3 converting it to capture-phase keep dismissal working.
- **F7-D8 — `stopPropagation` on the menu's own pointer events only.** The menu container and each item call `e.stopPropagation()` on `pointerdown` so a press that picks an item does NOT reach the container's dismiss-then-pan path and kill the menu before the click completes. This is isolated to the menu (a chrome sibling, not a node), so it does NOT violate Cross-Cutting §2's "no node-level `stopPropagation`" rule (SPEC :1109-1110).
- **F7-D9 — Single menu open at a time, enforced by one nullable state slot.** Menu state is a single `useState<MenuState | null>`; opening replaces any prior value (a second double-click just moves the menu), dismissing sets `null`. One slot IS the single-instance guarantee — there is no other popup in the renderer to coordinate with today.
- **F7-D10 — Full keyboard a11y in v1.** The menu ships full keyboard accessibility: `role="menu"` on the panel and `role="menuitem"` on the rows, an `aria-label`, focus the first item on open, Arrow Up/Down navigation between items, a focus trap while the menu is open, and return focus to the previously-focused element on close (plus Escape to dismiss). This is IN SCOPE for v1 (it overrides the earlier minimal-aria draft).

### Behavior & UX

- **Trigger.** A double-click whose target is the viewport container itself — empty canvas — opens the menu. Reuse the existing guard `e.target !== e.currentTarget || !canvasId` (`CanvasView.tsx:60`): a double-click that lands on a node, the `AppBar` strip/pills, or the `TitleBar` (any `pointerEvents:'auto'` chrome) does nothing. The bar's empty middle stays `pointerEvents:'none'` (`AppBar.tsx:138`), so a double-click there still reaches the canvas and opens the menu (consistent with F1-3).
- **On open, capture two things from the double-click event:** (1) the menu ANCHOR — `clientX/clientY` minus `containerRef`'s bounding rect, CLAMPED into the viewport (below); (2) the frozen SPAWN world point — `clientToWorld(e.clientX, e.clientY)` (`CanvasView.tsx:51-57` → `screenToWorldPoint`). Both are stored together in one `MenuState = { screenX, screenY, world }`.
- **Clamp.** The panel never spills off-screen. With an 8px gutter and the menu's fixed `MENU_W`/`MENU_H` box (F7-D5/F7-Q2): `screenX = clamp(cursorX, 8, max(8, viewportW − menuW − 8))`; `screenY = clamp(cursorY, BAR_H + 8, max(BAR_H + 8, viewportH − menuH − 8))`. The TOP clamp uses `BAR_H` (`theme.ts:61`, 36), not 8, so the menu clears the `AppBar` overlay and never opens half-hidden under the bar. `Math.max(...)` guards a viewport narrower/shorter than the menu (pins to the gutter rather than going negative).
- **The card.** A small floating panel (fixed `MENU_W` = 222 CSS px wide, ~6px inner padding, ~12px radius, 1px `color.line` border), a frosted-glass surface per F7-D5 with an elevation drop shadow and the specular/inset highlight from the glass primitive. Contents top-to-bottom:
  - A dim uppercase micro-label header "Add to canvas" — reuse the `microLabel` token (`theme.ts:64-70`, `font.mono`, 9px, 0.22em, uppercase) in `color.textDim`. Prefer reusing `microLabel` over re-deriving the mockup's 10.5px/0.08em.
  - A list (`.map` over an items array, built to grow) of item rows. Today exactly one: `Terminal`. Each row is a flex row (~9px padding, ~9px radius, ~12px gap) with:
    - A 32×32 outlined glass icon tile (translucent fill + `color.line` border, mirroring Feature-1 chip styling) holding a `font.mono` `>_` glyph tinted by the active canvas's channel hue (`channelHue`, `theme.ts:49`), falling back to `color.accent` when no channel resolves.
    - A two-line label column: a `Terminal` label in `color.text`, and a `Claude Code session` subtitle in `color.textDim`.
  - Row hover is a static low-alpha neutral/white background tint (the app's hover convention, e.g. `rgba(255,255,255,~0.06)`), NOT the mockup's hardcoded gray, and NO scale (Feature 1 D5).
- **Pick.** Clicking `Terminal` dispatches the existing `addNode` using the FROZEN `menu.world` (offset per F7-D4) and a fresh `crypto.randomUUID()` for both `id` and `ptyId`, default size `NODE_W=800`/`NODE_H=480` (`CanvasView.tsx:16-17`), `canvasId` from `view.canvasId`. The node is appended last (highest, F7-D6). Then the menu closes. The press preceding the click `stopPropagation`s (F7-D8) so it doesn't dismiss-then-pan.
- **Dismiss without choosing,** on either: Escape; OR a press anywhere on empty canvas. Empty-canvas dismissal must NOT block panning — the same press that closes the menu also starts the pan (F7-D7). A press on a node or chrome while the menu is open also dismisses it (the top-of-handler dismiss fires for any press reaching the gate; the `closest('[data-ui]')` guard exempts presses inside the menu).
- **Cross-window.** The double-click happens in exactly one `BrowserWindow` (the monitor under the cursor); only THAT window shows the menu (local `useState`, never `Scene`). Pointer events don't cross windows (memory: cross-window-pointer-handoff), so other windows correctly show nothing. The SPAWN, however, fans out: `addNode` flows through `window.mosaic.canvas.dispatch` → main `canvas-store` reducer → full-`Scene` broadcast to every window of that canvas — unchanged from today's double-click. `menu.world` is monitor-independent world space (it folded in this window's `physicalOffset`/`scaleFactor`), so every window interprets it identically, the same invariant cross-window drag relies on.

### Implementation approach (cite real files + sequence)

The change is localized to the renderer canvas layer plus one new component file. No `src/shared` reducer/action change is required — the spawn emits the existing `addNode`.

1. **New `src/renderer/canvas/AddMenu.tsx`** — the screen-space menu component (house style: inline `CSSProperties` + a per-component `<style>` block, like `AppBar`). Props: `{ x: number; y: number; items: { glyph: string; label: string; sub: string; onPick: () => void }[]; onDismiss: () => void; channelHue?: string }`. Root is `position:'absolute'; left:x; top:y` carrying a `data-ui` attribute (so the dismiss gate's `closest('[data-ui]')` check exempts it). Root `onPointerDown` and each item's `onPointerDown` call `e.stopPropagation()` (F7-D8); each item's `onClick` calls `e.stopPropagation()` then `onPick()`. Styling reads ONLY `theme.ts` tokens (`color`, `font`, `microLabel`, `channelHue`) — and consumes Feature 1's `glassPanel()` once it exists, falling back to inline `color.barFill` + `backdropFilter: blur(12px)` (mirroring `AppBar.tsx:145-147`) with an `@supports not (backdrop-filter: blur(1px))` opaque-`barFill` branch (F7-D5 / F1-9). For v1 the caller passes a single `Terminal` item. Implement full keyboard a11y (F7-D10): `role="menu"` on the panel and `role="menuitem"` on rows, an `aria-label`, focus the first item on open, Arrow Up/Down navigation between items, a focus trap while open, and return focus to the previously-focused element on close (plus Escape to dismiss).

2. **Extract a pure clamp helper into `src/shared/geometry.ts`** (keeps the math Electron-free + unit-testable, matching `worldContainerTransform`/`screenToWorldPoint`): `clampMenuAnchor(cursor: Point, viewport: {width,height}, menu: {width,height}, opts: {gutter, topInset}): Point`, returning the clamped `{x,y}` per F7-D2/clamp formula above (gutter 8, `topInset = BAR_H`). Pure and deterministic.

3. **Edit `CanvasView.tsx` — repurpose `onDoubleClick` (`:59-68`) to open the menu.** Keep the `e.target !== e.currentTarget || !canvasId` guard and the `clientToWorld(e.clientX, e.clientY)` call. Instead of dispatching `addNode`, compute the anchor (`containerRef` rect → `clampMenuAnchor`) and set menu state `{ screenX, screenY, world }`. Remove the inline `addNode` dispatch + `crypto.randomUUID()`/`NODE_W`/`NODE_H` from here (they move to step 4's spawn handler).

4. **Edit `CanvasView.tsx` — add menu state + spawn + render.**
   - `const [menu, setMenu] = useState<MenuState | null>(null)` (window-local UI, not `Scene` — F7-D9; putting it in `Scene` would pop a menu on every window, which is wrong).
   - A `spawnTerminal` callback that does the old dispatch using `menu.world` with the F7-D4 offset, then `setMenu(null)`: `const id = crypto.randomUUID(); dispatchCanvas({ type: 'addNode', node: { id, canvasId, x: menu.world.x − HEADER_H, y: menu.world.y − HEADER_H/2, width: NODE_W, height: NODE_H, ptyId: id } });`.
   - A stable `closeMenu = useCallback(() => setMenu(null), [])`.
   - Render `<AddMenu>` as a SIBLING of the world container, AFTER it in DOM order, INSIDE the `containerRef` viewport div (`CanvasView.tsx:170`, after the world container `:171-190`) so it positions in viewport CSS space, above nodes. Give it `zIndex: 20` so it sits above nodes but below the `AppBar`'s `zIndex:30` (`AppBar.tsx:135`) — F7-D6. Pass `channelHue` resolved from the active canvas.
   - Escape dismissal: a `useEffect` adding a `keydown` listener that calls `closeMenu()` on `Escape`, cleaned up on unmount (mirrors the mockup's `onKeyGlobal`).

5. **Edit `useCamera.ts` — wire empty-canvas dismissal without blocking pan (F7-D7).** Extend the hook signature (`useCamera.ts:16-22`) with an `onEmptyPointerDown?: () => void` (or a stable `closeMenu`) callback. At the TOP of `onPointerDown` (`:32`), BEFORE the pan gate at `:37`, run the dismiss when `canvasId` is set and the press is not inside the menu — `if (!(e.target as Element).closest('[data-ui]')) onEmptyPointerDown?.();` — then DO NOT return; fall through to the existing `e.target !== el` gate so an empty-canvas left-press still pans and a node/header press still doesn't. This is the single choke point (Cross-Cutting §1/§2); a separate CanvasView listener is rejected for ordering races with pan capture (`setPointerCapture`, `:42`) and Feature 4's raise. `CanvasView` passes `closeMenu` into `useCamera`.

**Sequence of commits (suggested):** (a) add `AddMenu.tsx` + the `clampMenuAnchor` helper + their unit/visual props; (b) repurpose `onDoubleClick` and add menu state/render/spawn in `CanvasView`; (c) wire the `useCamera` dismiss callback + Escape; (d) e2e for open/dismiss/select.

### Acceptance criteria (numbered, testable)

1. **F7-1 — open on empty double-click only.** A double-click whose `e.target === containerRef` opens the menu (menu state becomes non-null; `AddMenu` renders). A double-click on a node, on the `AppBar` strip/pills, or on the `TitleBar` does NOT open it and does NOT spawn. A double-click in the `AppBar`'s empty middle (pointer-transparent) DOES open it.
2. **F7-2 — replaces direct spawn.** A double-click on empty canvas NO LONGER spawns a node directly; `__canvasState()` node count is unchanged until the `Terminal` item is clicked. Picking `Terminal` then increments node count by exactly one.
3. **F7-3 — clamp keeps the panel on-screen.** `clampMenuAnchor` returns `x ∈ [8, max(8, viewportW − menuW − 8)]` and `y ∈ [BAR_H + 8, max(BAR_H + 8, viewportH − menuH − 8)]`; a double-click near the right/bottom edge yields an anchor whose panel box stays fully inside the viewport, and a near-top double-click yields `y ≥ BAR_H + 8` (never under the bar). The degenerate case (viewport smaller than menu) pins to the gutter, not a negative coordinate.
4. **F7-4 — spawn at the frozen world point, DPI-correct.** Picking `Terminal` dispatches `addNode` with `x`/`y` equal to the world point captured at double-click via `screenToWorldPoint`, offset by F7-D4. Asserted ABSOLUTELY (not just a round-trip) for `scaleFactor ∈ {1, 1.25}`, a non-zero `physicalOffset`, and `zoom !== 1` — proving the mockup's naive transform was not used (Cross-Cutting §4).
5. **F7-5 — frozen, not recomputed.** Panning the camera between opening the menu and clicking `Terminal` does NOT change the spawned node's world position (it equals the double-click-moment point), proving the point is frozen in state (F7-D3).
6. **F7-6 — title-bar-under-cursor offset.** The spawned node's `y` is `world.y − HEADER_H/2` and `x` is `world.x − HEADER_H` (world px), so the draggable header lands under the cursor; the offset is in world space and identical at `zoom ∈ {0.5, 1, 2}`.
7. **F7-7 — dismiss via Escape.** With the menu open, pressing Escape closes it (menu state `null`) and spawns nothing.
8. **F7-8 — dismiss on empty press WITHOUT blocking pan.** A left press on empty canvas while the menu is open closes the menu AND still starts a pan (the camera moves on the ensuing drag). The dismiss does not consume or short-circuit the pan gate (`useCamera.ts:37`).
9. **F7-9 — item click does not dismiss-then-pan.** `pointerdown` on a menu item / the menu chrome `stopPropagation`s so the container's dismiss-then-pan path does not fire; the menu survives the press long enough for the `Terminal` click to spawn, and no pan starts from clicking the menu.
10. **F7-10 — new node is highest.** After spawning over an existing node, the new node's key is LAST in `Object.keys(scene.canvas.nodes)`, so it paints on top under Feature 4's order — with NO numeric z-index on any node.
11. **F7-11 — menu z-index below the AppBar.** The rendered menu's effective stacking is above nodes but strictly below the `AppBar` (`zIndex` < 30); it does NOT use `z-index:99999`. An e2e/computed-style check confirms the `AppBar` remains hittable over the menu region.
12. **F7-12 — single instance / per-window.** A second double-click while the menu is open moves the single menu (no second panel). The menu renders only in the window where the double-click occurred; a sibling window of the same canvas shows no menu but DOES receive the spawned node via broadcast.
13. **F7-13 — tokens only, glass with fallback.** `AddMenu` references no mockup `T` hex literals — only `theme.ts` tokens; the panel has a non-zero `backdrop-filter` blur with an `@supports` opaque-`barFill` fallback, and `color.textDim` over the final glass alpha clears WCAG AA (re-validated per F1-7). Hover is a static background transition with no `scale(`/transform growth.
14. **F7-14 — no forbidden edits.** `TerminalPane.tsx`, `usePty.ts`, pty IPC, and xterm wiring are unmodified; no new `CanvasAction`, no `Scene` field, no IPC channel; the diff is limited to `CanvasView.tsx`, `useCamera.ts`, new `AddMenu.tsx`, `geometry.ts` (clamp helper), and tests.
15. **F7-15 — typecheck + lint pass** with no new errors.
16. **F7-16 — keyboard navigation: Arrow Up/Down move selection between menu items and Enter activates the focused item.**
17. **F7-17 — focus management: opening the menu focuses the first item and traps focus; closing (pick/Escape/dismiss) returns focus to the prior element.**

### Testing strategy

**Vitest unit (`tests/unit/`):**
- `geometry.test.ts` (extend): `clampMenuAnchor` — table-driven over cursor positions × viewport sizes × menu sizes. Assert the right/bottom nudge (`viewportW − menuW − 8`), the `BAR_H + 8` top floor, the 8px left/top gutter, and the degenerate-viewport pin (`Math.max` branch) — F7-3.
- `geometry.test.ts` (reuse/extend): the spawn point uses `screenToWorldPoint`, already covered; ADD the F7-D4 offset assertion — given a known world point, the dispatched `x/y` equal `world.x − HEADER_H` / `world.y − HEADER_H/2`, ABSOLUTE, parameterized over `scaleFactor ∈ {1, 1.25}`, non-zero `physicalOffset`, `zoom !== 1` (F7-4, F7-6; the load-bearing X-4 guard — a round-trip alone is insufficient, lessons #1).
- If the spawn-point assembly (world + offset) is extracted as a pure helper, unit-test it directly; otherwise assert it through the e2e dispatch payload.

> No jsdom/RTL component-render harness exists today (unit tests target pure modules). DOM-level assertions (menu open/dismiss, `pointer-events`, z-stacking, event ordering) are therefore done in Playwright e2e, not Vitest. Adding jsdom/RTL is an Ask-first decision.

**Playwright e2e (new `tests/e2e/add-menu.spec.ts`, modeled on `canvas-sync.spec.ts` — launch via `_electron`, enter the workspace, read `__canvasState`):**
- Double-click empty canvas → assert the menu element is visible and node count is UNCHANGED (F7-1, F7-2); double-click on a node and on a chrome cluster → assert no menu opens.
- Click the `Terminal` item → assert node count +1 and the new node's `x/y` match the expected frozen+offset world point computed from `__diag()` (`scaleFactor`/`physicalOffset`/`camera`) and the click rect — F7-2, F7-4, F7-6.
- Open the menu, pan the camera, then click `Terminal` → assert the node lands at the double-click-moment world point, not the post-pan point — F7-5.
- Open the menu → press Escape → assert it closes and no node spawned — F7-7. Open the menu → press on empty canvas and drag → assert the menu closed AND the camera panned — F7-8.
- Press on a menu item region → assert no pan started and the menu survives until the click resolves — F7-9.
- Spawn over an existing node → assert the new node is last in `Object.keys(nodes)` and the `AppBar` is still hittable above the menu region — F7-10, F7-11.
- Using the `MOSAIC_FAKE_DISPLAYS` rig: double-click in window A → assert window B shows no menu but receives the node after the pick — F7-12.
- Computed-style check on the panel: non-empty `backdropFilter`/`webkitBackdropFilter`; assert it does not carry `z-index:99999` — F7-11, F7-13.

### Boundaries

**Always:**
- Compute the spawn point with the real DPI-aware `screenToWorldPoint` via `clientToWorld` (`CanvasView.tsx:51-57`); freeze it at double-click time in menu state.
- Keep menu state window-local (`useState`), never in `Scene` (it must not broadcast to other windows).
- Read all colors/fonts from `theme.ts` tokens (`color`, `font`, `microLabel`, `channelHue`); consume the Feature-1 glass primitive when present, with the `@supports` opaque fallback.
- Keep the clamp math pure and Electron-free in `geometry.ts`, unit-tested with absolute assertions over `scaleFactor ∈ {1,1.25}` + non-zero offset.
- Wire dismissal at the top of `useCamera.ts` `onPointerDown` and fall through to the pan gate; guard with `closest('[data-ui]')`.
- Append the new node last so it is highest under Feature 4's insertion order; keep React keys stable (`key={n.id}`).
- Ship full keyboard a11y (role=menu/menuitem, aria-label, arrow-nav, focus trap, return-focus, Escape).
- Run typecheck + lint + unit + the new e2e before commit.

**Ask-first:**
- Adding any new `CanvasAction`, `Scene` field, IPC channel, or persisted-layout `VERSION` bump (none needed for v1).
- Adding a jsdom/RTL component-test runtime, or any dependency.
- Opening the menu from any trigger other than double-click (e.g. an AppBar `+` button or right-click context menu) — keep `AddMenu` trigger-agnostic but ship double-click only.
- Changing the default spawn node size (`NODE_W/NODE_H`) or adding per-item size presets.

**Never:**
- Re-implement the mockup's naive `screenToCanvas` (no `scaleFactor`/`physicalOffset`) — it misplaces nodes on high-DPI / non-anchor monitors (Cross-Cutting §4).
- Give the menu (or any node) a `z-index` that could cover the `AppBar` (no `z-index:99999`; menu `z` < 30; nodes have no z — SPEC :219, :783).
- Block panning when dismissing on empty-canvas press (no `return` after `closeMenu`; Cross-Cutting §1).
- `stopPropagation` anywhere that breaks the pan gate (`useCamera.ts:37`), the cross-window drag hand-off, or Features 2/3/4's capture-phase choke point — the menu's `stopPropagation` is confined to its own elements.
- Apply glass / `backdrop-filter` to `TerminalPane`, `CanvasView` world rendering, or any per-node element (perf; SPEC :214, :320). The menu is floating chrome, the only allowed glass surface here.
- Put menu state in `Scene` (would pop a menu on every window) or recompute the spawn point at click time (would drift on pan).
- Modify `TerminalPane.tsx`/`usePty.ts`/xterm wiring to make the menu work.

### Deferred (fast-follows)

- **Additional item types.** The item list is a `.map` built to grow; v1 ships only `Terminal`. New node kinds are a fast-follow once the node model supports them.
- **Alternate open triggers.** An AppBar `+` button or an empty-canvas right-click context menu reusing the trigger-agnostic `AddMenu` (Ask-first).
- **Size presets per item** (e.g. small/large terminal) selectable from the menu.
- **Measured menu height.** Swap the fixed `MENU_H` clamp for a measured (`getBoundingClientRect`/`ResizeObserver`) height once the item list grows past one item; the `clampMenuAnchor` helper already takes the menu size as a param, so this is a one-line caller change.

---

## Cross-Cutting Concerns

These concerns span multiple work-streams. They are the load-bearing invariants; a feature that
violates one breaks a sibling.

### 1. Shared pointer-precedence policy (the single most important contract)

Features **lock**, **shift-pan**, **ctrl-zoom**, and **click-to-raise** all key off the same
`pointerdown` over a terminal. They MUST share ONE precedence order — **non-negotiable, do not
contradict it anywhere**:

```
lock > shift-pan > ctrl-zoom > raise > normal-interact
```

- **lock** (Feature 6): if `scene.locked`, the highest-precedence gate wins — every other
  pointerdown handler must check `locked` first and bail.
- **shift-pan** (Feature 3): `e.shiftKey && e.button === 0` → pan; suppresses node-drag and raise.
- **ctrl-zoom** (Feature 2): `e.ctrlKey && e.button === 0` on a node → animated focal zoom.
- **raise** (Feature 4): a plain (no-modifier) left-button pointerdown on a node → raise to front.
- **normal-interact**: type into / select within xterm, header-drag a node.

Because there is **no central keybinding registry**, this order is enforced in **one place** —
`useCamera.ts`'s `onPointerDown` is the single choke point — with the node-level handlers (raise's
wrapper `onPointerDown`, `startDrag`) written as easily-vetoable guards (`if (e.shiftKey ||
e.ctrlKey) return;`, `if (locked) return;`). Landing these four streams independently risks
contradictory guards (e.g. raise firing on a Shift-press); they must be reconciled to this order
before merge. **A real keybinding registry is an Ask-first refactor — not in scope for any single
feature here.**

### 2. The single capture-phase pointerdown gate (container / `stopPropagation` / xterm barrier)

Two real obstacles recur across Features 2, 3, and 4:

- **xterm swallows pointer events** over the terminal body, so a press there may never reach the
  viewport container's listener.
- **The node header `stopPropagation`s** (`CanvasView.tsx:77`) so a header press never bubbles to
  the container either.

The agreed mitigation is **ONE capture-phase native `pointerdown` listener on the viewport
container** (in `useCamera.ts`, bound to `containerRef`) that hosts the precedence order. The
capture phase runs before xterm's bubble-phase handlers and before the header `stopPropagation`, so
that single gate governs zoom/pan/raise:

- Ctrl-zoom (F2) and shift-pan (F3) read their modifier from that capture-phase listener and call
  `preventDefault()` + `stopPropagation()` there to keep xterm from starting a selection.
- Shift-pan (F3) additionally turns `startDrag`'s unconditional `stopPropagation` into a
  **Shift-only early return** so a Shift-press over a header falls through to the pan path — the
  edit MUST be Shift-only; an over-broad change breaks the cross-window node-drag hand-off.
- Raise (F4) must NOT add a node-level `stopPropagation` (it would break the pan gate and starve
  the capture listener); it dispatches and lets propagation continue.
- **No changes to `TerminalPane`/xterm wiring** are permitted to solve these unless the
  capture-phase interceptor provably cannot — and only with approval.

### 3. Camera-write IPC fan-out (local animation + single commit)

Each `setCamera` pushes a **full `Scene` snapshot** to **every window of the canvas**
(`canvas-store.ts`). The whole-`Scene`-per-change broadcast is what keeps the model simple and was
sized to keep pan/zoom under the <16ms sync budget — but it means a naive per-frame write during an
animation fans N snapshots ~60×/s.

- Feature 2 (ctrl-zoom) MUST animate **locally** (drive the world container's CSS transform via a
  ref) and commit exactly **one** final `setCamera`. Other windows snap, they don't animate.
- Feature 5 (minimap) MUST memoize its fit math on `[nodes, this-canvas monitors, mapBox]` and
  recompute only the 4-number viewport rect per pan/zoom frame.
- Feature 4 (raise) relies on the reducer's **same-reference no-op guard** (return `state` when the
  node is already on top / missing) so the store skips the broadcast — without it, every body
  pointerdown (including the first keystroke into the active terminal) would fan a full `Scene`.

### 4. Coordinate-space discipline (physical-px world vs DIP bounds, `÷ scaleFactor`)

World coordinates are **PHYSICAL pixels**. The canonical transform is
`css = ((world − pan)·zoom − physicalOffset) ÷ scaleFactor` (`worldContainerTransform` +
`screenToWorldPoint` inverse, `shared/geometry.ts`); `physicalOffset` is subtracted **after** zoom,
never multiplied by it.

- Feature 2 (`fitNodeCamera`) must scale the CSS-px viewport by `scaleFactor` and include
  `physicalOffset` exactly as `onWheel` does, and account for the 36px `BAR_H` top inset.
- Feature 5 (`fitWorldRects`) must place monitor outlines in the **physical world frame**
  (`monitorWorldOffset` + `bounds × scaleFactor`), NOT via `layoutMonitors`' **DIP** scaling —
  reusing `layoutMonitors` directly would drift markers from outlines on any mixed-DPI rig.
- **At `zoom === 1` the wrong reading is indistinguishable**, so every test for these helpers MUST
  assert an **absolute** result with `scaleFactor ∈ {1, 1.25}` and a non-zero `physicalOffset` and
  `zoom !== 1` — a round-trip alone is insufficient (lessons #1). This is the single most
  bug-prone area in the codebase.

### 5. All new state is session-only (no `PersistedLayout` version bump)

Every flag and ordering this overhaul adds is **session-only**: the view-lock `locked` boolean
(Feature 6, D4), the click-to-raise node order (Feature 4, D-Q1), the minimap (Feature 5, F5-D5 —
no persisted fields), and the ctrl-zoom camera (Feature 2 — committed via the existing `setCamera`,
which already persists as part of the camera). None of these touch the persisted-layout shape or
require a `VERSION` bump. Bumping `VERSION` (to persist lock or minimap state later) is an
**Ask-first** decision and a listed fast-follow, never a silent change.

---

## Decisions (resolved)

Every load-bearing decision, with its chosen resolution. This is the decision log; the per-feature
"Decisions" subsections above are the authority for wording, and the Cross-Cutting section governs
the shared rows.

### Feature 1 — Liquid Glass + readable font

| ID | Resolution |
|----|------------|
| F1-D1 | Vendor a zero-dep CSS glass primitive (`src/renderer/styles/glass.ts`: `glassPanel()` + `GLASS_CSS`); reject the `liquid-glass-react` npm package (interactive wrapper + SVG filters break click-through + perf). |
| F1-D2 | Bake a faint fixed self-supplied sheen INTO the glass panel (chrome-only) so glass reads over the flat `#0b0d12` void; do NOT tint `color.bg` or add a global canvas texture. |
| F1-D3 | Glass limited to four surfaces: AppBar bar fill, TitleBar wordmark, picker chips (incl. `+ new`), monitor pips. `LaunchScreen` gets the font only. |
| F1-D4 | `font.sans` → Inter via `@fontsource/inter` (400/600/700, imported once in `main.tsx`), system stack kept as fallback; `font.mono` unchanged. |
| F1-D5 | Static frosted glass — NO hover scale/elasticity; keep the existing color/border + `:focus-visible` transitions only. |

### Feature 2 — Ctrl+click animated focal zoom

| ID | Resolution |
|----|------------|
| F2-D1 | One capture-phase native `pointerdown` listener on the viewport container reaches past xterm + header `stopPropagation`; no `TerminalPane`/xterm change. |
| F2-D2 | Ctrl+primary anywhere on a node (header or body) zooms; `startDrag` early-returns on `e.ctrlKey`. |
| F2-D3 | Initiator animates locally; one final `setCamera` snaps all other windows. Others do not animate. |
| F2-D4 | Per-frame application is a direct ref write to the world-container `transform` + grid `background-position`; exactly one `setCamera` at the end. |
| F2-D5 | The rAF loop lives in a new file, `src/renderer/canvas/useCameraAnimation.ts` (lifecycle + reduced-motion snap). |
| F2-D6 | Zoom-in only for v1; "zoom back out"/restore-prior-camera is deferred. |

### Feature 3 — Shift+drag pans over anything

| ID | Resolution |
|----|------------|
| F3-D1 | Suppress xterm selection via a capture-phase interceptor (no `TerminalPane` change); widen the pan gate to `e.shiftKey && e.button === 0` + a Shift-aware `startDrag` early return. |
| F3-D2 | Shift+drag over a node PANS; Alt/Ctrl over a node are reserved (not consumed) for future multi-select. |
| F3-D3 | Pan mode is latched at pointerdown; releasing Shift mid-drag keeps panning until pointerup. |
| F3-D4 | Extract a pure `isPan(e)` predicate and unit-test it in `tests/unit/use-camera.test.ts`. |
| F3-D5 | Cursor = `grabbing` only during an active Shift-pan; no hover-time `grab` hint over terminals. |

### Feature 4 — Click-to-raise

| ID | Resolution |
|----|------------|
| F4-D-Q1 | Session-only stacking via a new `raiseNode` action that reinserts the node key last; no persistence, no numeric `z`; same-reference no-op guard skips redundant broadcasts. |
| F4-D-Q2 | Raise dispatched explicitly at the top of `startDrag` AND on a left-button wrapper pointerdown — no bubble-order assumption. |
| F4-D-Q3 | Raise and focus are decoupled; focus stays xterm-local, no cross-window `focusedNodeId`. |
| F4-D-Q4 | Left button only; skip when `shiftKey` (shift-pan) or `ctrlKey` (ctrl-zoom) is held; middle/right never raise. |
| F4-stable-key | xterm survives the DOM reorder via stable `key={n.id}` + memoized `TerminalPane` (verify-only, asserted by AC #9). |

### Feature 5 — Bottom-corner minimap

| ID | Resolution |
|----|------------|
| F5-D1 | Display-only in v1: no `setCamera`, no store writes. Click-to-recenter is deferred. |
| F5-D2 | Fixed bottom-right, ~180×120 px, frosted glass matching the AppBar (`glassPanel()` + `color.barFill`); container `pointerEvents:'none'`, map box opts back in. |
| F5-D3 | The bright viewport rect is THIS window's region; sibling monitors are faint display-bounds outlines only. |
| F5-D4 | Map frame fits the union of node rects + monitor rects + the current-viewport rect, so "you-are-here" is always visible. |
| F5-D5 | Always visible whenever the window has an assigned canvas; no collapse/auto-hide, no persisted fields. |
| F5-D6 | Place markers + outlines in the PHYSICAL world frame (`monitorWorldOffset` + `bounds × scaleFactor`), never via `layoutMonitors`' DIP scaling; fit math memoized. |

### Feature 6 — View-lock toggle

| ID | Resolution |
|----|------------|
| F6-D1 | On lock, snap to `DEFAULT_CAMERA`; on unlock, restore the exact pre-lock camera (non-destructive snapshot/restore). |
| F6-D2 | Lock is ONE global boolean on `Scene`, mirroring `entered` at every layer; all windows lock/unlock together. |
| F6-D3 | The pre-lock camera is snapshotted RENDERER-side; `CanvasStore.setLocked` is a trivial bool flip. |
| F6-D4 | Session-only; resets to unlocked on relaunch (no `PersistedLayout` change, no `VERSION` bump). |
| F6-D5 | Lock gates EVERY viewport-mutation entry point (pan, zoom, spawn, drag, and any future F2/F3/F4/minimap handler) — top of the precedence policy. |

### Feature 7 — Double-click "Add to canvas" menu

| ID | Resolution |
|----|------------|
| F7-D1 | The menu fully replaces the direct double-click spawn; `onDoubleClick` opens the menu and the `addNode` dispatch (id + size) moves into the item's spawn handler. Trigger unchanged (double-click empty canvas). |
| F7-D2 | Two distinct coordinate results, never conflated: the MENU ANCHOR is viewport CSS px (no scaleFactor/offset); the SPAWN POINT is DPI-aware world px via `screenToWorldPoint`/`clientToWorld`. Reject the mockup's naive `screenToCanvas`. |
| F7-D3 | The spawn world point is FROZEN at the double-click moment in menu state, never recomputed at item-click time (camera may pan; the click lands on the menu, not the canvas). |
| F7-D4 | Title-bar-under-cursor spawn offset derived from the real header height (`HEADER_H=26`): `x = world.x − HEADER_H`, `y = world.y − HEADER_H/2`; applied in world space (zoom-independent). Reject the mockup's literal `-40/-18`. |
| F7-D5 | The menu is a glass card consuming Feature 1's `glassPanel()`/`GLASS_CSS` (inline AppBar-style glass + `@supports` opaque fallback until it lands); tokens only, no mockup hex; static hover, no elasticity. |
| F7-D6 | New node is highest via Feature 4's insertion order (appended last, no numeric z); the menu is chrome at `zIndex:20` (above nodes, below the AppBar's 30) — never `z-index:99999`. |
| F7-D7 | Dismiss via the single capture-aware choke point: `closeMenu()` at the TOP of `useCamera` `onPointerDown` before the pan gate, then fall through (never block pan); `closest('[data-ui]')` guard + Escape. |
| F7-D8 | `stopPropagation` confined to the menu's own pointer events (container + items) so an item press doesn't dismiss-then-pan; isolated to chrome, never a node-level stop. |
| F7-D9 | Single menu open at a time, enforced by one nullable `useState<MenuState\|null>` slot (window-local, never `Scene`); a second double-click moves the one menu. |
| F7-D10 | Full keyboard a11y in v1: `role="menu"`/`role="menuitem"`, `aria-label`, focus first item on open, Arrow Up/Down nav, focus trap while open, return focus on close, Escape to dismiss. |

### Cross-cutting

| ID | Resolution |
|----|------------|
| X-1 (precedence) | One order, enforced in one place: `lock > shift-pan > ctrl-zoom > raise > normal-interact`; node-level guards stay single + easily-vetoable; a keybinding registry is Ask-first. |
| X-2 (capture gate) | ONE capture-phase `pointerdown` listener on the viewport container in `useCamera.ts` governs zoom/pan/raise past xterm + header `stopPropagation`; no `TerminalPane` change. |
| X-3 (IPC fan-out) | Animate locally + commit exactly one `setCamera`; memoize minimap fit; raise relies on the reducer same-reference no-op — never fan a full `Scene` per frame. |
| X-4 (coordinate space) | Physical-px world, `÷ scaleFactor`, `physicalOffset` subtracted after zoom; new helpers tested with absolute assertions over `scaleFactor ∈ {1, 1.25}`, non-zero `physicalOffset`, `zoom !== 1`. |
| X-5 (session-only state) | All new flags/order are session-only; no `PersistedLayout` `VERSION` bump; bumping it later is Ask-first. |

---

## Deferred / Fast-follows

Aggregated from every feature's `Deferred` subsection. All are additive over v1 and out of scope
for this overhaul.

- **Zoom back out / restore prior camera (Feature 2, D6).** Snapshot the pre-zoom `Camera` on
  Ctrl+click and restore it on a follow-up gesture (Ctrl+click empty background or a repeat
  Ctrl+click on the framed node). Requires remembering a per-window pre-zoom camera; not needed for
  v1 since wheel and pan already zoom out.
- **Minimap click-to-recenter (Feature 5, F5-D1).** Map a clicked map point back to a world point
  and dispatch `setCamera` (the existing `useCamera.ts` / `store.ts` write path) to recenter the
  camera. Re-introduces a camera write path and must respect the `lock > shift-pan > ctrl-zoom >
  raise > normal-interact` precedence policy.
- **Persist the view-lock across sessions (Feature 6, D4).** Add `locked?: boolean` to
  `PersistedLayout`, bump `VERSION`, tolerate it in `loadLayout`, write it in `saveLayout`, seed it
  into the `CanvasStore` constructor, and persist on toggle. Currently session-only; the `VERSION`
  bump is Ask-first.
- **Persist node stacking order across sessions (Feature 4, D-Q1).** Would require a
  `PersistedLayout` `VERSION` bump and a node-order field, outside the current "node edits aren't
  persisted" policy; rejected for v1 (raise dies with the session).
- **Minimap reference-image / placement-style refinement.** The original request referenced a
  display-layout mockup that never attached; F5-D2 settled placement (bottom-right, ~180×120,
  frosted glass) without it. A later pass can refine size/anchor/styling against a supplied
  reference image.
- **Light mode / themed glass.** Glass tokens and the contrast invariant (F1-7) are authored for
  the dark `#0b0d12` void today. A light theme would re-derive the glass alpha/sheen and re-validate
  contrast against the new background; not in scope for this overhaul.
- **Additional "Add to canvas" item types (Feature 7).** The item list is a `.map` built to grow;
  v1 ships only `Terminal`. New node kinds are a fast-follow once the node model supports them.
- **Alternate open triggers for the add menu (Feature 7).** An AppBar `+` button or an empty-canvas
  right-click context menu reusing the trigger-agnostic `AddMenu`; v1 is double-click only (Ask-first).
- **Per-item size presets in the add menu (Feature 7).** Selectable small/large terminal (or other
  per-item sizes) from the menu; v1 spawns the fixed `NODE_W`/`NODE_H`.
- **Migrate the add menu's inline glass to `glassPanel()` (Feature 7, F7-D5).** Swap the AppBar-style
  inline `backdrop-filter` glass for Feature 1's `glassPanel()`/`GLASS_CSS` once `glass.ts` ships — a
  localized style-object swap.
- **Measured add-menu height for the clamp (Feature 7, F7-Q2).** Replace the fixed `MENU_H` with a
  measured (`getBoundingClientRect`/`ResizeObserver`) height once the item list grows past one item;
  `clampMenuAnchor` already takes the menu size as a param, so this is a one-line caller change.

---

> SPEC.md (the as-built product spec) remains authoritative for the inherited multi-monitor engine,
> PTY lifecycle, persistence model, and physical-px world transform this overhaul builds on. Where
> this document is silent, SPEC.md governs.
