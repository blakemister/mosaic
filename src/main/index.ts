import { app, BrowserWindow, ipcMain } from 'electron';
import { IpcChannel } from '@shared/types';
import type { DisplaySet } from '@shared/types';
import { registerCanvasIpc, registerPtyIpc } from './ipc';
import { CanvasStore } from './canvas-store';
import { DisplayManager } from './display-manager';
import { WindowManager } from './window-manager';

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

void app.whenReady().then(() => {
  registerIpc();
  const ptyManager = registerPtyIpc();

  // Source of truth for the canvas world. Seed default assignments before any
  // window exists so the first snapshot each renderer fetches is complete.
  const canvasStore = new CanvasStore();
  const displayManager = new DisplayManager();
  ensureAssigned(canvasStore, displayManager.displaySet);
  registerCanvasIpc(canvasStore);

  // One frameless window per physical monitor, pinned to its bounds; reconciled
  // on every hotplug/arrangement change with no restart (Checkpoint B).
  const windowManager = new WindowManager();
  windowManager.start(displayManager);

  // Keep assignments complete as monitors come and go.
  displayManager.onChange((set) => ensureAssigned(canvasStore, set));

  app.on('activate', () => {
    // On macOS, re-sync windows to the current displays if they were all closed.
    if (BrowserWindow.getAllWindows().length === 0) {
      windowManager.sync(displayManager.displaySet);
    }
  });

  // Tear down cleanly: kill every PTY (no orphaned shells) and detach the
  // display/window managers' listeners before the process exits.
  app.on('before-quit', () => {
    ptyManager.killAll();
    windowManager.dispose();
    displayManager.dispose();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
