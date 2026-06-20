# Mosaic — Lessons & Gotchas

Hard-won fixes from the build, so we catch these classes of bug faster (or never make
them again). Each entry: **symptom → root cause → fix (commit) → guardrail**. The
guardrails are the point — read them before touching geometry, DPI, drag, or PTY code.

> Source of truth when docs and code disagree: trust `src/shared/geometry.ts` + the git
> log over prose. The pre-implementation SPEC's DIP model, `offset = bounds − anchor`,
> ~50px bezel, and imported-HTML launch screen are all superseded.

Numbers are **stable IDs** (SPEC/plan/todo cross-reference them) — entries are grouped by
subsystem, so the order is thematic, not sequential.

---

## Geometry & coordinates

### 1. Monitor offset applied in world space instead of screen space — the zoom-alignment bug
**Symptom:** terminals duplicated/slid across monitors when zoomed; fine at zoom 1.
**Root cause:** the physical offset was multiplied by zoom (treated as world units). A monitor
sits at a FIXED pixel offset on the desk regardless of canvas zoom, so the offset must be
subtracted AFTER zoom: `screen = (world − pan)·zoom − offset`. The wrong form
`−(pan+offset)·zoom` is algebraically identical **only at zoom === 1**, so the error sat on the
bug's cancellation surface and shipped through the spec example, the code, exhaustive unit
tests, and a 4-reviewer adversarial pass.
**Fix:** `da7c8db` (offset in screen space), generalized in `f0a926e` to the physical-px world;
`bbfefcd` deleted the dead `worldToScreen`/`ScreenTransform` that still encoded the bug.
**Guardrail:** test transforms with **non-identity values for every parameter**, varying ≥2 at
once in one assertion, with ≥1 absolute hand-computed output. A round-trip/inverse test proves
self-consistency, **not** correctness — a shared error cancels. For stitched multi-viewport
transforms, assert the seam stays contiguous at `zoom ∈ {0.5, 1, 2}` with `offset ≠ {0,0}`.
Keep exactly ONE canonical transform; delete parallels. (memory: `test-transforms-off-identity`)

### 2. Mixed-DPI: a 125% monitor drawn 25% oversized, ~380px out of alignment
**Symptom:** content on the 125% middle monitor was bigger and drifted further the more right you went.
**Root cause:** (1) world was DIP and each window rendered at the shared zoom without dividing by
its `scaleFactor`, so a 125% monitor drew the same world span into too many CSS px; (2) offsets
summed raw DIP widths, so a 1536-DIP/125% monitor contributed 1536 instead of its true **1920
physical px**, and everything past it slid by the accumulated DPI error.
**Fix:** `f0a926e` — world is now PHYSICAL px; transform `css = ((world − pan)·zoom −
physicalOffset)/scaleFactor`; `physicalSpan()` integrates each DIP segment by the covering
monitor's scale; grid cell + origin also `/scaleFactor`.
**Guardrail:** keep ONE explicit coordinate space (physical px) and document the exact equation
including `/scaleFactor`. Unit-test a mixed-DPI seam for continuity AND uniform physical size
(absolute CSS px). Build a hardware **injection seam** (`MOSAIC_FAKE_DISPLAYS`) so the real rig
is reproducible in CI. (memory: `mixed-dpi-physical-world`)

### 3. The 8px `<body>` margin that broke cross-DPI alignment
**Symptom:** the alignment e2e measured every monitor 8–10px off; a stray scrollbar.
**Root cause:** the browser default 8px `<body>` margin inset the canvas. As **CSS px** that's a
different PHYSICAL inset per monitor (8px @100%, 10px @125%), shifting each monitor's world
origin by a monitor-dependent amount. At uniform DPI a constant 8px just looks like a border, so
it was easy to miss.
**Fix:** `f0a926e` — reset `margin/padding:0`, full-size, `overflow:hidden` on `html, body,
#root` in `src/renderer/index.html`. Found by the new alignment test.
**Guardrail:** for any full-bleed / pixel-aligned multi-monitor surface, zero the UA
margin/padding explicitly; never trust CSS-px insets to be physically uniform across displays.
The `deskX == worldX` e2e catches a reintroduced inset.

### 4. 2D/stacked mixed-DPI: a 125% monitor on top captured the bottom row's horizontal scale
**Symptom:** stacking a different-DPI monitor above a row threw a bottom monitor out of line.
**Root cause:** `physicalSpan` integrates each axis segment by the scale of the monitor
"covering" it; when monitors overlap in projection (a stacked monitor projects onto the same
x-range as the row) it picked the FIRST cover, sometimes the wrong (stacked) one.
**Fix:** `1232a09` — tie-break overlapping covers by the one aligned with the target on the
PERPENDICULAR axis (its row for x, its column for y): `covers.find(s => s.plo < prefer.hi &&
prefer.lo < s.phi) ?? covers[0]`.
**Guardrail:** when projecting a 2D layout onto one axis, never assume non-overlapping covers —
tie-break by perpendicular alignment. (Still open: 3+ DPIs in L/T, diagonal-only adjacency,
both-axis overlap.)

### 5. Stable global frame: a per-group anchor flipped on reassignment and jumped every view
**Symptom:** reassigning one monitor's canvas slid the OTHER monitors that weren't touched.
**Root cause:** offsets were measured against a per-group anchor (leftmost monitor *currently* on
that canvas). Removing the anchor monitor flipped the anchor and recomputed everyone's offset.
**Fix:** `e1c9400` — offsets are computed in ONE global frame anchored over ALL present displays.
A monitor's offset depends only on its own physical position; assignment decides only which
monitors share a camera and see which nodes.
**Guardrail:** an anchor/origin for a spatial layout must depend only on stable physical facts,
never on mutable grouping/selection state. Regression-test leftmost-removal: reassign-away-and-
back must restore identical offsets. (memory: `stable-global-frame`)

### 9. Bezel default → 0 (gapless); count DISTINCT seam columns
**Symptom:** prose said ~50px bezel; the screen showed a hop that read like misalignment. Also a
2×2 wall double-counted the bezel.
**Root cause:** the ~50px default modeled a frame gap but didn't match the prose; `bezelGapBefore`
originally counted every monitor to the left (stacked monitors share ONE vertical seam).
**Fix:** `86ef702` (`DEFAULT_BEZEL_PX = 0`, gapless; overlay removed, minimal `__diag` kept);
`a76f33d` (count distinct seam columns via a Set of x-positions).
**Guardrail:** when a default diverges from the spec, change one so they agree. When accumulating
a per-boundary quantity in 2D, dedupe by boundary identity, not element count. Remove debug
overlays once signed off; keep only a minimal read-only diagnostics seam.

### 13. Native chrome must OVERLAY the canvas pointer-transparently — never inset OR block it
**Symptom:** the T4.1 instrument bar silently removed the drag affordance from a node near the top
of the world on a high-DPI monitor (fine at 100%).
**Root cause:** the bar correctly OVERLAYS the full-bleed canvas (an inset breaks cross-DPI
alignment, #3) but was a solid element with default pointer-events. A node at world y≈40 renders at
CSS y = 40/scaleFactor (=32 at 125%, lower the higher up you go), so its draggable header lands UNDER
the 36px bar and the bar ate the pointerdown. At scaleFactor 1 the header (CSS y 40) clears the bar,
so the drag e2e (run at sf 1) and the boundingBox-only alignment test both passed — the bug lived
only OFF the identity scale, the same cancellation surface as #1 and #3.
**Fix:** the bar fill is `pointer-events: none`; only its control clusters opt back in
(`pointer-events: auto`). The canvas (pan / double-click spawn / node drag) then works through the
bar's empty space at every DPI; the high-DPI overlap is purely cosmetic.
**Guardrail:** floating chrome over a pixel-aligned multi-monitor surface must be pointer-transparent
except on its actual controls — never a solid slab, and never a draggable OS title bar (it would drag
the pinned window off its monitor). Don't reason about "does the bar cover the content" at
scaleFactor 1 only: world→CSS `/scaleFactor` means a fixed-CSS-px overlay covers MORE world at higher
DPI. Pin it with a drag-through-overlay e2e at a non-1 scaleFactor (`dpi-alignment.spec.ts`).

---

## Multi-window / Electron

### 6. Cross-window node drag: pointer events don't cross BrowserWindows (+ all end-paths)
**Symptom:** dragging a terminal across monitors — the node stopped tracking the cursor at the
monitor boundary and drifted away.
**Root cause:** the drag was handled inside its origin window (`setPointerCapture` + window-local
delta). Each monitor is its own top-level `BrowserWindow` and **pointer events do not cross
between them.** A first world-space fix could also wedge a node "grabbed" (release in the bezel
gap fired no `pointerup`; unmount mid-drag leaked listeners; overlapping releases raced).
**Fix:** `021abf6` — broadcast the drag as `scene.drag` (a monitor-independent world-space grab
offset). Whichever window the cursor is over drives `moveNode` via its own `physicalOffset`. One
`useEffect` owns the listeners; EVERY end routes through `setDrag(null)`: pointerup, primary-
button-up off-window (`(buttons & 1) === 0`, so a bezel-gap release can't wedge it),
pointercancel, blur, and unmount-while-driving. `setDrag` drops redundant ends.
**Guardrail:** never assume a single window's pointer capture spans the desktop — hand off cross-
window interactions in a shared viewport-independent space, broadcast through the source of
truth, and let whichever window owns the cursor drive. For any capture-style interaction,
enumerate ALL end-paths (release, release outside any surface, cancel, focus loss, unmount mid-
interaction) and make the terminal state idempotent. (memory: `cross-window-pointer-handoff`)

### 7. PTY data-loss: reassigning a monitor killed its owned shell
**Symptom:** moving a monitor to another canvas ended its running `claude` session.
**Root cause:** an owner/mirror split made one window "own" the PTY; reassigning it unmounted the
pane and `TerminalPane` killed the PTY on unmount. A shell must outlive any single view. (Also:
StrictMode double-mount spawned-killed-respawned a real OS process; a late `getState()` could
clobber a newer broadcast.)
**Fix:** `f79c381` — spawn is idempotent (first window creates, later mounts attach); panes NEVER
kill the PTY on unmount (dispose the xterm, leave the process; `killAll` reaps on quit); owner/
mirror dropped. `d6a3ba0` dropped StrictMode. `store.ts` latches the initial fetch to LOSE to any
push that arrived.
**Guardrail:** tie a long-lived OS resource's lifecycle to the logical entity (the node), not a
component mount. Make spawn idempotent (stable id) and reap centrally on quit. Don't run
resource-owning components under StrictMode unless spawn is idempotent. Seed-from-fetch must lose
to a live push. **Supersedes** T1.3's "closing the pane kills the PTY" and the PTY-lifecycle clause
of SPEC criterion #3 (needs Blake's call). **Code hygiene left undone:** `TerminalPane.tsx` +
`CanvasView.tsx` header comments and `canvas.ts`'s `ownerDisplayId` docstring still describe the
retired owner/mirror + kill-on-close model, and the `pty:kill` channel / `usePty.kill` control are
orphaned (no pane-close caller) — tracked in the todo follow-ups.

### 8. node-pty N-API ABI: no electron-rebuild needed; AttachConsole error is cosmetic
**Symptom:** expected a native-rebuild step; saw `Error: AttachConsole failed`.
**Root cause:** node-pty 1.1.0 ships N-API prebuilds (ABI-stable across Node and Electron) — no
rebuild needed. The AttachConsole error is the console-process-list helper failing in non-
interactive contexts; cosmetic — ConPTY's `ClosePseudoConsole` still tears down the tree.
**Fix:** `daa2fac` — verified the same prebuilt binary round-trips a real PTY under both
system-Node (modules=137) and Electron 42 (modules=146) ABIs; no `@electron/rebuild` added.
**Guardrail:** before adding electron-rebuild, check for N-API prebuilds and empirically round-
trip under BOTH ABIs. Don't chase the cosmetic AttachConsole error. (memory: `node-pty-electron-abi`)

### 14. Packaging a native module: unpack it from the asar + skip the rebuild
**Symptom (avoided):** a `.node` binary can't be `dlopen`'d from inside `app.asar`, so a packaged
build would fail to load node-pty at runtime; separately, electron-builder's default `npmRebuild`
would demand a C++ toolchain to rebuild it.
**Fix:** `electron-builder.yml` (T4.3) — `asarUnpack: '**/node_modules/node-pty/**'` lands the
prebuilt `.node` + ConPTY/winpty helpers on disk in `app.asar.unpacked/`; `npmRebuild: false`
because the 1.1.0 N-API prebuild already loads under Electron (#8 — no rebuild, no toolchain).
Targets: NSIS (assisted, per-user, no admin) + portable, unsigned (no cert → dismissable
SmartScreen warning, fine for a personal tool). Icon generated dependency-free from the brand
glyph (`scripts/make-icon.mjs` writes PNG-compressed entries into `build/icon.ico` using only
Node's `zlib`).
**Guardrail:** any native (`.node`) dependency MUST be `asarUnpack`ed; verify by `require`-ing the
PACKAGED module path (`app.asar.unpacked/...`) and spawning once — don't trust that dev works. If a
native dep ships ABI-stable N-API prebuilds, set `npmRebuild: false` to avoid needing a build
toolchain on the packaging box. `dist/` is gitignored — commit the config + icon, never the
artifacts. (memory: `node-pty-electron-abi`)

### 15. Package size: bundled deps belong in devDependencies; trim cross-platform native binaries
**Symptom:** the first package shipped `react`/`react-dom`/`@xterm/*`/`zustand` inside `app.asar`
(17 MB) even though Vite already inlines them into `out/renderer`, plus node-pty's arm64 + darwin
prebuilds in an x64 Windows build.
**Root cause:** electron-builder ships everything in `dependencies`. With electron-vite's
`externalizeDepsPlugin`, only deps the MAIN/PRELOAD process `require()`s at runtime need to be
external (here: just `node-pty`). Renderer deps are bundled, so they're build-time from the
package's view.
**Fix:** moved the bundled renderer deps to `devDependencies` (only `node-pty` stays in
`dependencies`); added `files` exclusions for node-pty's `prebuilds/{win32-arm64,darwin-*}`, the
arm64 conpty, and its `src/scripts/deps`. Result: `app.asar` 17 MB → 1.5 MB, unpacked −20 MB,
installer −3.4 MB. Verified the trimmed node-pty still spawns from the packaged path.
**Guardrail:** in an electron-vite app, `dependencies` should contain ONLY externalized (native /
un-bundled) modules; everything the renderer bundles goes in `devDependencies` — do NOT "promote"
react back to `dependencies` (it silently re-bloats `app.asar` by ~15 MB). Exclude a native dep's
cross-platform prebuilds for the target arch. Prove the win with before/after `app.asar` + installer
bytes, and re-run the packaged-module spawn check after any node-pty `files` exclusion.

---

## State & persistence

### 10. Persistence keyed by stable fingerprint, atomic write, collision warning
**Symptom (avoided):** Electron's numeric `Display.id` churns across restart/replug → lost
assignments; a crash mid-write could truncate the layout; cloned displays could silently collide.
**Fix:** `45b3f69` + `f79c381` — assignments persist to `userData/layout.json` keyed by a stable
fingerprint (label + resolution + position; excludes volatile id/scaleFactor/rotation). Saved
immediately (assignments) / debounced 250ms (cameras) / flushed on quit; MERGED not replaced so
an unplugged monitor keeps its mapping; cameras pruned to live canvases; `saveLayout` writes
temp+rename atomically; collisions warn (don't silently drop).
**Guardrail:** key cross-session state on a stable derived fingerprint, never a volatile runtime
id; write config atomically; surface key collisions. Restart-with-isolated-`--user-data-dir` e2e
proves a reassignment survives relaunch.

### 11. Launch-screen policy: first-run-only behind a one-line pure-function toggle
**Root cause:** open-every-launch (`c5ad451`) helped discoverability but annoyed returning users.
**Fix:** `9a16aca` — pure `shouldEnterWorkspace(hasSavedLayout, alwaysShowLaunch)` in
`@shared/launch`; `ALWAYS_SHOW_LAUNCH = false` is the whole switch; unit-tested both states.
**Guardrail:** make policy toggles a single named constant flipping a PURE function, with a unit
test pinning both states — documented and trivially reversible, not scattered through bootstrap.

---

## Process

### 12. Adversarial review + a hardware injection seam earned their keep — repeatedly
**Observation:** single-pass implementation under-covers edge cases, and multi-monitor behavior
can't be exercised in CI without hardware.
**What worked:** an adversarial review pass found the bezel double-count (`a76f33d`), the cross-
window drag wedge/leak/re-entrancy holes (`021abf6`), and the PTY data-loss + late-getState race
(`f79c381`); a math review confirmed the mixed-DPI geometry independently (`f0a926e`). The
`MOSAIC_FAKE_DISPLAYS` injection hook lets `dpi-alignment.spec.ts` reproduce the real 3-monitor
mixed-DPI rig on one display and prove every world tick collapses onto one continuous line.
**Guardrail:** run an adversarial review on every non-trivial subsystem before "done." Build an
injection seam for hardware-dependent behavior. Treat the SPEC as living — reconcile it to the
code at each post-mortem.

### 16. Whole-codebase audit: fan out to find, verify adversarially, then fix serially
**Observation:** a one-shot "clean up the code" pass misses things and risks unsafe edits.
**What worked (`mosaic-code-audit` workflow):** 8 area-auditors fanned out across all 27 source files
× 5 dimensions (correctness / dead-code / simplification / perf / test-gaps), then an INDEPENDENT
skeptic re-read the code behind each finding before it counted — 43 raw → 36 confirmed real, and 5 of
those were marked `fixSafe: false` (real issue, but the proposed fix as written would break strict TS
or regress behavior, e.g. removing `ownerDisplayId` from one site only, or `(buttons & 1) === 0`
killing a middle-button pan). Fixes were then applied SERIALLY in the main loop (not in the workflow):
the changes were cross-cutting (the `pty:kill` removal spanned 6 files) so parallel mutation would
conflict, and each logical group ran typecheck/lint/unit/e2e before commit.
**Testability seams the fixes needed:** inject the broadcast sink into `CanvasStore` (Electron-free →
unit-testable, mirrors `PtyManager`'s injected events) and add a `batch()` to coalesce broadcasts;
extract `serializeTerminal` to a pure module typed against a narrow structural buffer (no xterm import);
add `src/renderer/global.d.ts` to `tsconfig.node.json` so a renderer-store test sees the `window.mosaic`
augmentation. **Guardrail:** find in parallel, but trust a finding only after an independent verifier
re-derives it from the code; apply cross-cutting fixes serially with the gate suite between groups; and
when a fix needs testability, prefer dependency injection / a narrow structural type over a config hack.
