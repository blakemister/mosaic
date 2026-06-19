import { app, BrowserWindow, ipcMain } from 'electron';
import { IpcChannel } from '@shared/types';
import { registerPtyIpc } from './ipc';
import { DisplayManager } from './display-manager';
import { WindowManager } from './window-manager';

/** Register main-process IPC handlers. */
const registerIpc = (): void => {
  ipcMain.handle(IpcChannel.Ping, () => 'pong' as const);
};

void app.whenReady().then(() => {
  registerIpc();
  const ptyManager = registerPtyIpc();

  // One frameless window per physical monitor, pinned to its bounds. The
  // WindowManager subscribes to the DisplayManager and reconciles windows to the
  // live display set at startup and on every hotplug/arrangement change — no
  // restart needed (Checkpoint B / Success Criterion 2).
  const displayManager = new DisplayManager();
  const windowManager = new WindowManager();
  windowManager.start(displayManager);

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
