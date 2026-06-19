import { join } from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { IpcChannel } from '@shared/types';
import { registerPtyIpc } from './ipc';

/** Create the (single, for now) frameless renderer window. */
const createWindow = (): BrowserWindow => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    frame: false,
    show: false,
    backgroundColor: '#0b0d12',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());

  // electron-vite injects the dev-server URL in `dev`; the packaged app loads
  // the built file.
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return win;
};

/** Register main-process IPC handlers. */
const registerIpc = (): void => {
  ipcMain.handle(IpcChannel.Ping, () => 'pong' as const);
};

void app.whenReady().then(() => {
  registerIpc();
  const ptyManager = registerPtyIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  // Don't orphan shell children: kill every PTY before the process exits.
  app.on('before-quit', () => ptyManager.killAll());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
