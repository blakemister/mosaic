---
type: reference
title: Mosaic — Lessons & Gotchas
description: The Mosaic gotchas log — numbered bug-classes and the guardrails that killed them.
visibility: private
up: /tasks/_index.md
created: 2026-06-19
updated: 2026-07-01
---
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

---

## v-next: owned nodes (Tier-1)

The typed-node milestone (browser / file-browser / Monaco editor on the mixed-DPI canvas) added a
new surface — out-of-process native overlays, arbitrary-site web content, and disk access from a
sandboxed renderer — and with it new bug-classes. These were caught by per-kind adversarial passes,
a cross-cutting review gauntlet, and (decisively, twice) in-app verification.

### 17. fs path confinement on a lexical `path.resolve` — a junction inside the root escapes
**Symptom:** the file-browser node confined every path to the user's home, yet a security audit read
`C:\Windows\System32\config\SAM` through it.
**Root cause:** `path.resolve` is purely lexical — it normalises `..` but does NOT follow symlinks. A
non-admin Windows user can `mklink /J` a junction inside their own home pointing anywhere; the resolved
path still lexically starts with `root + sep`, so the guard passed and `fs.readFileSync` followed the
junction out of the root. The unit tests used string paths, so the lexical check looked correct.
**Fix:** `409425f` — `assertConfinedPath` uses `fs.realpathSync` (canonicalises through links) for both
root and target; the manager realpaths its root too; Windows ADS/device colons are rejected; the
confinement error no longer echoes the path. Proven by junction-escape tests at the guard AND manager.
**Guardrail:** confine filesystem access with `fs.realpathSync`, never a lexical `path.resolve`/string
prefix. Any path-confinement test MUST create a real symlink/junction pointing outside the root and
assert it's rejected — a string-only test cannot see the symlink class.

### 18. A discriminated-union variant's valid-empty sentinel rejected by `isNonEmptyString`
**Symptom:** spawning a file-browser node silently did nothing — the node never appeared.
**Root cause:** a files node uses `cwd: ''` as the sentinel for "the allowed root", but the IPC node
guard validated the variant field with `isNonEmptyString(cwd)`, so the `canvas:action` boundary
rejected every files node as malformed. Unit tests (which built nodes with a non-empty cwd) and the
builder agent's own gate both passed — only spawning the node in the REAL app surfaced it.
**Fix:** `409425f` — `isCanvasNode` and persistence `coerceNode` validate the files variant with
`typeof cwd === 'string'` (empty is valid); a unit test pins the `''` case.
**Guardrail:** when a variant field has a meaningful empty value, validate `typeof === 'string'`, not
`isNonEmptyString`. And: **in-app verification is not optional** — a green unit + lint + typecheck gate
missed this entirely because the bug lived at the IPC-dispatch boundary, not in any pure unit. Spawn
every interactive node in the running app before calling it done.

### 19. A native overlay driven by every window of a shared canvas re-parents every frame
**Symptom:** a browser node straddling a monitor seam flickered; its `WebContentsView` bounced between
the two windows.
**Root cause:** a `WebContentsView` has ONE parent window, but every monitor of a shared canvas has the
node in its (canvas-scoped, not viewport-scoped) `nodes` list, so all of them pushed `setBounds` with a
different displayId every frame and the manager re-parented it each time. A viewport-INTERSECT filter
didn't help — a straddler intersects both viewports.
**Fix:** `7b74fdd` — SINGLE-OWNER by node CENTER: only the window whose viewport contains the node's
centre point drives the overlay; the other shows the transparent placeholder until the centre crosses.
**Guardrail:** a single out-of-process surface positioned by N windows needs exactly ONE deterministic
owner per frame (the centre-point window), not "every window that can see it". The renderer stays the
sole transform evaluator; main is a dumb applier (so the two processes can't drift — generalizes #1).

### 20. A persistence VERSION bump that rejects the old version wipes every user's layout
**Symptom (designed-out before it shipped):** bumping `PersistedLayout.VERSION` 1→2 with the existing
reject-on-mismatch `loadLayout` would have made every upgrading user's monitor→canvas assignments +
cameras vanish on first launch.
**Root cause:** `loadLayout` was `if (version === VERSION) accept; else return null` — a `null` means
"fresh start", i.e. silently discard the user's whole saved layout. A version bump turns that guard
into a data-wipe.
**Fix:** `be2a67a` — `loadLayout` is a per-version LADDER: a `version: 1` file is ACCEPTED and upgraded
in place (assignments + cameras preserved, nodes defaulted/migrated, missing `kind` coerced to
`terminal`); only a genuinely unknown version/shape returns null. Proven by an absolute-output test that
loads a static v1 fixture STRING and asserts the hand-computed v2 object (not a save→load round-trip).
**Guardrail:** every persisted-schema version bump must ACCEPT every prior version it can read (a
migration ladder), never reject-on-mismatch. Test migration with a static old-version fixture string +
an absolute expected object — a round-trip only proves the new version is self-consistent.

### 21. Untrusted-renderer IPC payloads reaching the store/reducer unvalidated
**Symptom:** a hostile/buggy renderer could dispatch `addNode` with an unknown `kind` (crashing every
window's render via `NODE_BODIES[undefined]`), or `setCamera`/`setDrag` with non-finite/garbage fields,
straight into the source-of-truth.
**Root cause:** the renderer runs arbitrary commands/sites and is the threat actor, but `canvas:action`
/ `setDrag` / `setEntered` / `setLocked` cast the payload by TS annotation only (erased at runtime) and
dispatched it. The PTY channels predate the typed-node work and validated nothing either.
**Fix:** `bb4bfbf` (isCanvasNode at the boundary) + `f90c97c` (every CanvasAction variant + DragState
validated; setEntered/setLocked coerced `=== true`). Zero-dep guards in `shared/ipc-guards.ts`.
**Guardrail:** validate EVERY renderer→main IPC payload at the main boundary with a runtime guard, not
a TS cast. The renderer is untrusted; a hostile message must be dropped (warn) before it reaches a sink.

### 22. A guest `WebContentsView` on the default session, shared with trusted windows
**Symptom:** the browser node's guest view (arbitrary cross-origin sites) shared the default Electron
session — cookies/storage/permissions — with Mosaic's own trusted windows, and could request camera/mic
/geolocation or download files to disk.
**Root cause:** the guest `webPreferences` locked down node/sandbox/preload but left the SESSION shared,
and wired no permission/download policy.
**Fix:** `7b74fdd` — every guest view runs on an isolated `guest:browser` session partition; that
session denies all permission requests and `preventDefault`s `will-download`; combined with no mosaic
preload, will-navigate AND will-redirect confined to http(s), and `setWindowOpenHandler` deny.
**Guardrail:** an embedded view of untrusted web content gets its OWN session partition + a deny-by-
default permission handler + a download block, in addition to the renderer-isolation flags. Guard BOTH
`will-navigate` (renderer-initiated) and `will-redirect` (server 3xx) — a 302 → `file://` slips past a
navigate-only guard.

### 23. Owned-node lifecycle keyed to the pane mount instead of the node entity
**Design (the generalization of #7 to owned nodes):** a browser node's `WebContentsView` and an editor
node's Monaco `ITextModel` are long-lived resources that must outlive a pane unmount — a monitor
reassignment / pan-out / window close re-mounts the placeholder and would otherwise destroy a logged-in
page or unsaved edits.
**Fix:** the browser view is MAIN-driven, keyed to node id: created on `addNode(kind:'browser')`,
destroyed ONLY on `removeNode`, central `destroyAll` at quit, idempotent create survives remount
(`feeee60`, `9e51ef6`). The editor model lives in a renderer module-scope `Map<nodeId, ITextModel>`
(survives React unmount), disposed only by a store-subscription reaper when the node leaves the scene —
never on unmount (`095d5a4`).
**Guardrail:** tie a node's long-lived resource to its ENTITY (node id) with idempotent create + central
reap, and drive create/destroy from the node lifecycle (add/remove), NOT the component mount/unmount.
A placeholder unmount must NEVER tear down the resource. (memory: `node-pty-electron-abi` lineage.)

### 24. A native overlay is OS-composited ABOVE the DOM — chrome must INSET the view, not paint over it
**Symptom:** the browser node's new DOM nav row (back/forward/reload + address bar + spinner) rendered into
the node body but the native page pixels drew straight over it — the row was in the DOM yet invisible,
unclickable, with no region the user could steer the view from.
**Root cause:** a browser node's real pixels are an out-of-process `WebContentsView` overlay (#19, #23),
which Electron OS-composites ABOVE the renderer's DOM, not within it. DOM chrome painted in the same screen
rect the view covers is simply occluded — z-index, stacking context, and DOM pointer-events are all powerless
against an OS-composited surface. Nav chrome can only live in a region the view does NOT cover. This is the
dual of #13 (a DOM bar must not block the canvas) one layer down: here a native view blocks DOM.
**Fix:** `a65cef7` — the overlay's top inset became `HEADER_H + BROWSER_NAV_H` for a browser node (vs
`HEADER_H` for every other kind): `CanvasView` passes the larger inset to `overlayBounds`, and `BrowserPane`
paints its nav row into exactly that freed `BROWSER_NAV_H` strip (a new `src/shared/canvas.ts` constant, 30px,
co-located with `HEADER_H` because both the inset math and the row height must agree). Below the row the body
stays transparent so the view shows through. `browser-node.spec`'s overlay-invariant assertion moved to the
new inset; `dpi-alignment` pins only `term-*`, so it was unaffected.
**Guardrail:** an OS-composited native view sits ABOVE the DOM unconditionally — to show ANY chrome over a
node backed by one, INSET the view by the chrome's height and paint the chrome into the freed region; never
rely on DOM stacking to layer over a `WebContentsView`. Keep the inset constant and the chrome's own height as
ONE shared number so they can't drift. (memory: `native-overlay-insets-dom-chrome`.)

### 25. A new header affordance reshapes test hit-targets — the ✕ stole raise.spec's header click
**Symptom:** after the kind-agnostic node-close ✕ landed, `raise.spec`'s header-right clicks started CLOSING
the node under test instead of raising it — the test removed its own target mid-assertion.
**Root cause:** the ✕ button is `marginLeft:'auto'`, so it owns the header's far-right corner. `raise.spec`
clicked the header strip at `box.width - 12` to bring a node forward — that x now lands squarely on the ✕,
which dispatches `removeNode`. The affordance silently moved the hit-target the test had hard-coded; nothing
about the raise logic changed, the click just hit a newer control sitting where the test reached.
**Fix:** `72ab90c` — moved the raise clicks to `box.width - 40` (left of the ✕, still on the exposed header
strip), matching the inset `canvas-sync`/`dpi-alignment` already use for the same reason. The ✕ owns the
corner; the rest of the header still drags/raises.
**Guardrail:** any new corner/edge affordance on a shared surface reshapes the hit-target map for every
coordinate-hard-coded e2e that clicks that surface — re-audit each `box.width - N` (and the like) when you add
one, and converge sibling specs onto one shared safe inset rather than per-spec magic numbers. A click test
that targets a strip by raw offset is fragile to exactly this; prefer aiming at a stable sub-region.

### 26. Editor save must be gated on a clean saved-baseline — a scratch/failed-load buffer can't truncate the file
**Symptom (designed-out):** Ctrl+S on a path-less scratch buffer, or on a buffer whose initial disk read
FAILED (its content is an error-comment placeholder), would otherwise have written that buffer to disk —
overwriting a real file's contents with an empty scratch or an error message we never actually loaded.
**Root cause:** the naive save writes `model.getValue()` to `node.path`. But a freshly-spawned editor model
may have no path at all (scratch), or may hold an error placeholder because the load rejected — in both cases
there is no trustworthy on-disk baseline, so writing the live buffer would truncate/clobber the target.
**Fix:** `58ef709` — `save` is gated on `editorPath && SAVED_VERSION.has(id)`: a node id only gets a
`SAVED_VERSION` baseline once its content has been SUCCESSFULLY loaded from disk (the loaded content is set as
the baseline, which also enables save). A scratch buffer (no path) and a failed-load error buffer (no baseline
entry) therefore can never write. The dirty dot compares Monaco's `alternativeVersionId` against that same
baseline, so undo-to-saved clears it. A write failure is logged, never swallowed.
**Guardrail:** gate a write-back on proof of a clean origin read, not merely on "the buffer has content" — a
buffer you couldn't load is not a buffer you may save over. Make "successfully loaded from disk" the SAME
sentinel that both enables the save path and seeds the dirty baseline, so the two can't disagree.

### 27. A leftover far-flung test node polluted the minimap fit-span — cross-test node hygiene
**Symptom:** an e2e that spawned a node ~world 100k left it on the canvas; a LATER minimap test then read a
fit-span stretched to enclose that distant node, making its click-to-recenter marker math pixel-imprecise and
flaky.
**Root cause:** the minimap fits a frame over the UNION of monitors, every node, and the viewport (F5-D4). One
far-out node spawned by an earlier test and never removed inflates that union enormously, so every marker in a
later test compresses toward a point — a real cross-test leak through shared canvas state, not a minimap bug.
The spawn test passed in isolation; the damage only showed in whatever ran after it.
**Fix:** `191a967` — the spawn test now `removeNode`s the node it created (and the recenter test removes its
own `mm-rc` node), so neither leaks into a successor's fit-span. The new click-to-recenter test, which clicks a
marker and asserts the node lands at window center, depends on a tight, unpolluted span.
**Guardrail:** a test that mutates shared, persisted canvas state (spawning a node, especially a far-flung one)
MUST clean up after itself — a leftover node is a silent dependency on test order for anything that later reads
aggregate geometry (fit-spans, bounding unions, minimaps). Spawn-and-remove, don't spawn-and-leave.

### 28. The address-bar draft must be focus-gated, or an incoming state push clobbers what you're typing
**Symptom:** typing a URL into the browser node's address bar, a `browser:state` push (title/url/nav-flag
update from the live view) would arrive mid-keystroke and overwrite the field with the page's current url,
eating the user's input.
**Root cause:** the address bar is a controlled input whose value mirrors the live view's url, and
`browser:state` pushes land asynchronously and often (every navigation step, load event, title change). A naive
effect that copies `state.url` into the draft on every push fights the user for the field whenever one arrives
while typing.
**Fix:** `a65cef7` — an `editing` flag (set on the input's `onFocus`, cleared on `onBlur`) gates the mirror:
`useEffect(() => { if (!editing) setDraft(state?.url ?? ''); }, [state?.url, editing])`. While the user is
editing, incoming pushes do NOT touch the draft; on submit, `editing` stays true so the field keeps focus and
isn't clobbered until the user clicks away, at which point it resyncs to the live url. (Submit still routes
`bare → https://` and main re-validates http(s), so the draft can't reach a privileged scheme — see #22/#21.)
**Guardrail:** a controlled input that mirrors an asynchronously-pushed source of truth must suppress the
mirror WHILE the user is editing (a focus/editing flag) — otherwise the live feed and the user's keystrokes
race for the field. Resync from the source only on blur, never mid-edit.
