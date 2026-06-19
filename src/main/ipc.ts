import { BrowserWindow, ipcMain } from 'electron';
import { PtyChannel } from '@shared/types';
import type { PtyData, PtyExit, PtyInput, PtyKill, PtyResize, PtySpawnRequest } from '@shared/types';
import { PtyManager } from './pty-manager';

/**
 * Broadcast a PTY event to every live window. In M1 there is one window; once
 * spanning lands (M3) this is what fans output out to every window of a canvas.
 */
const broadcast = (channel: string, payload: PtyData | PtyExit): void => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
};

/** Wire the renderer↔PtyManager channels. Returns the manager so main can kill all on quit. */
export const registerPtyIpc = (): PtyManager => {
  const manager = new PtyManager({
    onData: (msg) => broadcast(PtyChannel.Data, msg),
    onExit: (msg) => broadcast(PtyChannel.Exit, msg),
  });

  // invoke → spawn surfaces failures back to the renderer (the promise rejects).
  ipcMain.handle(PtyChannel.Spawn, (_event, req: PtySpawnRequest) => {
    manager.spawn(req);
  });
  ipcMain.on(PtyChannel.Input, (_event, msg: PtyInput) => manager.write(msg.id, msg.data));
  ipcMain.on(PtyChannel.Resize, (_event, msg: PtyResize) => manager.resize(msg.id, msg.cols, msg.rows));
  ipcMain.on(PtyChannel.Kill, (_event, msg: PtyKill) => manager.kill(msg.id));

  return manager;
};
