import { join } from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { CanvasChannel, IpcChannel } from '@shared/types';
import type { DisplaySet } from '@shared/types';
import {
  createCanvasState,
  DEFAULT_BEZEL_PX,
  DEFAULT_NODE_H,
  DEFAULT_NODE_W,
  type DisplayGeometry,
  type Scene,
} from '@shared/canvas';
import { groupByCanvas } from '@shared/geometry';
import { shouldEnterWorkspace } from '@shared/launch';
import { registerBrowserIpc, registerCanvasIpc, registerFilesIpc, registerPtyIpc } from './ipc';
import type { HostWindow } from './web-contents-view-manager';
import { CanvasStore } from './canvas-store';
import { DisplayManager } from './display-manager';
import { WindowManager } from './window-manager';
import { fromFingerprintAssignments, loadLayout, saveLayout, toFingerprintAssignments } from './persistence';

/** First-run default: every monitor shares one canvas (shows off spanning). */
const DEFAULT_CANVAS = 'main';

/** Register main-process IPC handlers. */
const registerIpc = (): void => {
  ipcMain.handle(IpcChannel.Ping, () => 'pong' as const);
};

/** Assign any monitor that has no canvas yet to the default shared canvas. */
const ensureAssigned = (store: CanvasStore, set: DisplaySet): void => {
  for (const display of set.displays) {
    if (!store.state.assignments[display.id]) {
      store.dispatch({ type: 'assignMonitor', displayId: display.id, canvasId: DEFAULT_CANVAS });
    }
  }
};

/** The physical display geometry renderers need to place their world containers. */
const toGeometry = (set: DisplaySet): DisplayGeometry[] =>
  set.displays.map((d) => ({ id: d.id, bounds: d.bounds, scaleFactor: d.scaleFactor }));

/**
 * Give each monitor a starter terminal it owns, placed near that monitor's world
 * offset so it lands ON its own monitor (not off-screen behind a physical offset).
 */
const seedNodes = (store: CanvasStore, set: DisplaySet): void => {
  // Skip the offset computation (which integrates over ALL monitors) entirely
  // when every monitor already has its node — the common metrics-changed case.
  const pending = set.displays.filter((d) => !store.state.nodes[`term-${d.id}`]);
  if (pending.length === 0) return;

  const inputs = set.displays.map((d) => ({
    id: d.id,
    canvasId: store.state.assignments[d.id] ?? DEFAULT_CANVAS,
    bounds: d.bounds,
    scaleFactor: d.scaleFactor,
  }));
  const offsets = new Map<string, { x: number; y: number }>();
  for (const group of groupByCanvas(inputs, DEFAULT_BEZEL_PX)) {
    for (const monitor of group.monitors) offsets.set(monitor.id, monitor.worldOffset);
  }

  for (const display of pending) {
    const id = `term-${display.id}`;
    const canvasId = store.state.assignments[display.id] ?? DEFAULT_CANVAS;
    const offset = offsets.get(display.id) ?? { x: 0, y: 0 };
    store.dispatch({
      type: 'addNode',
      node: {
        kind: 'terminal',
        id,
        canvasId,
        x: offset.x + 40,
        y: offset.y + 40,
        width: DEFAULT_NODE_W,
        height: DEFAULT_NODE_H,
        ptyId: id,
      },
    });
  }
};

void app.whenReady().then(() => {
  registerIpc();
  const ptyManager = registerPtyIpc();
  // Files nodes: stateless read-on-demand IPC rooted at the user's home dir. Every
  // path is confined to this root in main before any fs call; nothing to reap.
  // MOSAIC_FILES_ROOT overrides the root for e2e (same test-injection pattern as
  // MOSAIC_FAKE_DISPLAYS) so the save test writes into a temp dir, never real home.
  registerFilesIpc(process.env.MOSAIC_FILES_ROOT || app.getPath('home'));

  // Source of truth for the canvas world, plus the cross-session layout map.
  const layoutPath = join(app.getPath('userData'), 'layout.json');
  const saved = loadLayout(layoutPath);
  // The renderer push: fan a payload out to every live window. A node straddling
  // a seam must reach both windows, so the simplest correct thing is to send to
  // all; each renderer filters by id (scene mirror, pty output, browser state).
  const broadcastToAll = (channel: string, payload: unknown): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    }
  };
  const broadcastScene = (scene: Scene): void => broadcastToAll(CanvasChannel.State, scene);
  // First run shows the launch/control screen; returning users (a saved layout
  // exists) open straight into their workspace. The wordmark reopens it on
  // demand. Flip ALWAYS_SHOW_LAUNCH in @shared/launch to force it every launch.
  const canvasStore = new CanvasStore(
    broadcastScene,
    createCanvasState(),
    DEFAULT_BEZEL_PX,
    shouldEnterWorkspace(saved !== null),
  );
  const displayManager = new DisplayManager();

  // Fingerprint→canvas map carried across sessions. Merged (not replaced) on save
  // so a monitor unplugged at save time keeps its mapping for the next replug.
  let persistedAssignments: Record<string, string> = saved?.assignmentsByFingerprint ?? {};

  /** Assign any present-but-unassigned monitor to its saved canvas (by fingerprint). */
  const restoreSavedAssignments = (set: DisplaySet): void => {
    const byId = fromFingerprintAssignments(persistedAssignments, set.displays);
    for (const [displayId, canvasId] of Object.entries(byId)) {
      if (!canvasStore.state.assignments[displayId]) {
        canvasStore.dispatch({ type: 'assignMonitor', displayId, canvasId });
      }
    }
  };

  // Startup restore: assignments first, then cameras (a separate loop, so the
  // default camera assignMonitor seeds is overwritten by the restored one).
  // Coalesced into one push (no windows exist yet, but it keeps the path uniform
  // with hotplug and the scene consistent if a window opens mid-restore).
  canvasStore.batch(() => {
    restoreSavedAssignments(displayManager.displaySet);
    for (const [canvasId, camera] of Object.entries(saved?.cameras ?? {})) {
      canvasStore.dispatch({ type: 'setCamera', canvasId, camera });
    }
    ensureAssigned(canvasStore, displayManager.displaySet);
    // Restore persisted nodes BEFORE seeding, so seedNodes only fills displays
    // that don't already have their `term-<id>` node (a restored terminal keeps
    // its saved id ⇒ no duplicate). Browser/files/editor nodes restore here too.
    for (const node of saved?.nodes ?? []) canvasStore.dispatch({ type: 'addNode', node });
    seedNodes(canvasStore, displayManager.displaySet);
    canvasStore.setDisplays(toGeometry(displayManager.displaySet));
  });

  // One frameless window per physical monitor, pinned to its bounds; reconciled
  // on every hotplug/arrangement change with no restart (Checkpoint B).
  const windowManager = new WindowManager();
  windowManager.start(displayManager);

  // Browser nodes: one out-of-process WebContentsView per node, hosted in the
  // window the renderer routes its setBounds to. Needs windowManager.windows for
  // the displayId→window lookup, so it is wired after the windows exist — and
  // BEFORE registerCanvasIpc, which drives the view lifecycle off addNode/removeNode.
  const browserManager = registerBrowserIpc(
    (displayId) => windowManager.windows.get(displayId) as HostWindow | undefined,
    broadcastToAll,
  );

  // The canvas IPC owns the main-driven owned-resource teardown on removeNode (an
  // explicit node close): destroy the browser view / kill the terminal's PTY.
  registerCanvasIpc(canvasStore, browserManager, ptyManager);

  // The startup restore above dispatched its addNodes INSIDE the batch, BEFORE
  // registerCanvasIpc was wired — so the main-driven create never fired for
  // restored browser nodes. Create their views once here so a persisted browser
  // node gets its WebContentsView on launch (create is idempotent).
  //
  // Gate on a LIVE canvas: only create the view for a browser node on a canvas
  // some monitor is actually assigned to. A node on an unassigned canvas is never
  // rendered by any window, so it would never get a setBounds — a live, never-
  // positioned page burning a WebContents for nothing. Skip it; it stays viewless
  // until (if ever) its canvas goes live and the node is re-added through the IPC.
  const liveCanvasIds = new Set(Object.values(canvasStore.state.assignments));
  for (const node of Object.values(canvasStore.state.nodes)) {
    if (node.kind !== 'browser' || !liveCanvasIds.has(node.canvasId)) continue;
    try {
      browserManager.create({ id: node.id, url: node.url });
    } catch (err) {
      console.warn(`Mosaic: restoring browser node "${node.id}" failed — ${(err as Error).message}`);
    }
  }

  // Persist layout. Assignments are low-frequency + important → saved immediately;
  // cameras (pan/zoom) and node edits (add/move/remove/raise) are high-frequency → debounced.
  const fingerprintOf = (displayId: string): string | undefined =>
    displayManager.displaySet.displays.find((d) => d.id === displayId)?.fingerprint;
  const persistNow = (): void => {
    persistedAssignments = {
      ...persistedAssignments,
      ...toFingerprintAssignments(canvasStore.state.assignments, fingerprintOf),
    };
    const liveCanvases = new Set(Object.values(persistedAssignments));
    const cameras = Object.fromEntries(
      Object.entries(canvasStore.state.cameras).filter(([canvasId]) => liveCanvases.has(canvasId)),
    );
    // Don't persist auto-seeded per-display terminals (`term-<displayId>`): seedNodes
    // re-creates them each launch, and Electron's display id is volatile across
    // reboots, so persisting them would accumulate a stale orphan every boot.
    // User-spawned terminals (uuid id) and browser/files/editor nodes DO persist.
    const nodes = Object.values(canvasStore.state.nodes).filter(
      (n) => !(n.kind === 'terminal' && n.id.startsWith('term-')),
    );
    saveLayout(layoutPath, { assignmentsByFingerprint: persistedAssignments, cameras, nodes });
  };
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleSave = (): void => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, 250);
  };
  canvasStore.setOnChange((action) => {
    if (action.type === 'assignMonitor') persistNow();
    else if (
      action.type === 'setCamera' ||
      action.type === 'addNode' ||
      action.type === 'moveNode' ||
      action.type === 'removeNode' ||
      action.type === 'raiseNode'
    )
      scheduleSave();
  });

  // Keep assignments complete as monitors come and go; a replugged monitor
  // reclaims its saved canvas before the default fills any gaps.
  displayManager.onChange((set) => {
    // Coalesce the restore→ensure→seed→setDisplays burst into a single push so a
    // hotplug doesn't fan out ~2N+1 transiently-inconsistent snapshots per window.
    canvasStore.batch(() => {
      restoreSavedAssignments(set);
      ensureAssigned(canvasStore, set);
      seedNodes(canvasStore, set);
      canvasStore.setDisplays(toGeometry(set));
    });
  });

  app.on('activate', () => {
    // On macOS, re-sync windows to the current displays if they were all closed.
    if (BrowserWindow.getAllWindows().length === 0) {
      windowManager.sync(displayManager.displaySet);
    }
  });

  // Tear down cleanly: kill every PTY (no orphaned shells) and detach the
  // display/window managers' listeners before the process exits.
  app.on('before-quit', () => {
    if (saveTimer) clearTimeout(saveTimer);
    persistNow(); // flush the latest layout
    ptyManager.killAll();
    browserManager.destroyAll();
    windowManager.dispose();
    displayManager.dispose();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
