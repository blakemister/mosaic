import { BrowserWindow, ipcMain } from 'electron';
import { CanvasChannel, PtyChannel } from '@shared/types';
import type { PtyData, PtyExit, PtyInput, PtyResize, PtySpawnRequest } from '@shared/types';
import { isCanvasNode } from '@shared/canvas';
import type { CanvasAction, DragState } from '@shared/canvas';
import { PtyManager } from './pty-manager';
import type { CanvasStore } from './canvas-store';

/**
 * Broadcast a PTY event to every live window. When a node straddles a seam its
 * PTY output must reach both windows of the canvas, so the simplest correct
 * thing is to fan out to all windows; each renderer filters by pty id.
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

  // invoke → the handler's promise is tied to spawn's result, so a synchronous
  // node-pty spawn failure rejects the renderer's invoke (shown in the pane).
  ipcMain.handle(PtyChannel.Spawn, (_event, req: PtySpawnRequest) => manager.spawn(req));
  ipcMain.on(PtyChannel.Input, (_event, msg: PtyInput) => manager.write(msg.id, msg.data));
  ipcMain.on(PtyChannel.Resize, (_event, msg: PtyResize) => manager.resize(msg.id, msg.cols, msg.rows));

  return manager;
};

/** Wire the renderer↔CanvasStore channels: fetch the snapshot, dispatch actions. */
export const registerCanvasIpc = (store: CanvasStore): void => {
  ipcMain.handle(CanvasChannel.GetState, () => store.scene);
  ipcMain.on(CanvasChannel.Action, (_event, action: CanvasAction) => {
    // The renderer is untrusted: reject an addNode whose node fails the structural
    // guard (e.g. an unknown kind), which would otherwise crash every window's render.
    if (action?.type === 'addNode' && !isCanvasNode(action.node)) {
      console.warn('Mosaic: rejecting addNode with an invalid node payload');
      return;
    }
    store.dispatch(action);
  });
  ipcMain.on(CanvasChannel.SetEntered, (_event, entered: boolean) => store.setEntered(entered));
  ipcMain.on(CanvasChannel.SetLocked, (_event, locked: boolean) => store.setLocked(locked));
  ipcMain.on(CanvasChannel.SetDrag, (_event, drag: DragState | null) => store.setDrag(drag));
};
