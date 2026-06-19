import { join } from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { IpcChannel } from '@shared/types';
import type { DisplaySet } from '@shared/types';
import { createCanvasState, DEFAULT_BEZEL_PX, type DisplayGeometry } from '@shared/canvas';
import { groupByCanvas } from '@shared/geometry';
import { shouldEnterWorkspace } from '@shared/launch';
import { registerCanvasIpc, registerPtyIpc } from './ipc';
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

const NODE_W = 800;
const NODE_H = 480;

/** The physical display geometry renderers need to place their world containers. */
const toGeometry = (set: DisplaySet): DisplayGeometry[] =>
  set.displays.map((d) => ({ id: d.id, bounds: d.bounds, scaleFactor: d.scaleFactor }));

/**
 * Give each monitor a starter terminal it owns, placed near that monitor's world
 * offset so it lands ON its own monitor (not off-screen behind a physical offset).
 */
const seedNodes = (store: CanvasStore, set: DisplaySet): void => {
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

  for (const display of set.displays) {
    const id = `term-${display.id}`;
    if (store.state.nodes[id]) continue;
    const canvasId = store.state.assignments[display.id] ?? DEFAULT_CANVAS;
    const offset = offsets.get(display.id) ?? { x: 0, y: 0 };
    store.dispatch({
      type: 'addNode',
      node: {
        id,
        canvasId,
        ownerDisplayId: display.id,
        x: offset.x + 40,
        y: offset.y + 40,
        width: NODE_W,
        height: NODE_H,
        ptyId: id,
      },
    });
  }
};

void app.whenReady().then(() => {
  registerIpc();
  const ptyManager = registerPtyIpc();

  // Source of truth for the canvas world, plus the cross-session layout map.
  const layoutPath = join(app.getPath('userData'), 'layout.json');
  const saved = loadLayout(layoutPath);
  // First run shows the launch/control screen; returning users (a saved layout
  // exists) open straight into their workspace. The wordmark reopens it on
  // demand. Flip ALWAYS_SHOW_LAUNCH in @shared/launch to force it every launch.
  const canvasStore = new CanvasStore(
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
  restoreSavedAssignments(displayManager.displaySet);
  for (const [canvasId, camera] of Object.entries(saved?.cameras ?? {})) {
    canvasStore.dispatch({ type: 'setCamera', canvasId, camera });
  }

  ensureAssigned(canvasStore, displayManager.displaySet);
  seedNodes(canvasStore, displayManager.displaySet);
  canvasStore.setDisplays(toGeometry(displayManager.displaySet));
  registerCanvasIpc(canvasStore);

  // Persist layout. Assignments are low-frequency + important → saved immediately;
  // cameras are high-frequency (pan/zoom) → debounced; node edits aren't persisted.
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
    saveLayout(layoutPath, { assignmentsByFingerprint: persistedAssignments, cameras });
  };
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleSave = (): void => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, 250);
  };
  canvasStore.setOnChange((action) => {
    if (action.type === 'assignMonitor') persistNow();
    else if (action.type === 'setCamera') scheduleSave();
  });

  // One frameless window per physical monitor, pinned to its bounds; reconciled
  // on every hotplug/arrangement change with no restart (Checkpoint B).
  const windowManager = new WindowManager();
  windowManager.start(displayManager);

  // Keep assignments complete as monitors come and go; a replugged monitor
  // reclaims its saved canvas before the default fills any gaps.
  displayManager.onChange((set) => {
    restoreSavedAssignments(set);
    ensureAssigned(canvasStore, set);
    seedNodes(canvasStore, set);
    canvasStore.setDisplays(toGeometry(set));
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
    windowManager.dispose();
    displayManager.dispose();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
