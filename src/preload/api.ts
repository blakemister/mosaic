import { BrowserChannel, CanvasChannel, FilesChannel, IpcChannel, PtyChannel } from '@shared/types';
import type {
  BrowserState,
  FilesReadDirResult,
  FilesReadFileResult,
  FilesWriteResult,
  MosaicApi,
  PtyData,
  PtyExit,
  Unsubscribe,
} from '@shared/types';
import type { Scene } from '@shared/canvas';

/**
 * The minimal IPC transport the API needs, injected so the channel wiring is
 * pure and unit-testable with mocks (no Electron import here).
 */
export type IpcTransport = {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  send: (channel: string, ...args: unknown[]) => void;
  on: (channel: string, listener: (...args: unknown[]) => void) => Unsubscribe;
};

/** Build the `window.mosaic` API from an IPC transport. */
export const createMosaicApi = (t: IpcTransport): MosaicApi => ({
  ping: () => t.invoke(IpcChannel.Ping) as Promise<'pong'>,
  pty: {
    spawn: (req) => t.invoke(PtyChannel.Spawn, req) as Promise<void>,
    input: (msg) => t.send(PtyChannel.Input, msg),
    resize: (msg) => t.send(PtyChannel.Resize, msg),
    onData: (listener) => t.on(PtyChannel.Data, (msg) => listener(msg as PtyData)),
    onExit: (listener) => t.on(PtyChannel.Exit, (msg) => listener(msg as PtyExit)),
  },
  canvas: {
    getState: () => t.invoke(CanvasChannel.GetState) as Promise<Scene>,
    dispatch: (action) => t.send(CanvasChannel.Action, action),
    onState: (listener) => t.on(CanvasChannel.State, (msg) => listener(msg as Scene)),
    setEntered: (entered) => t.send(CanvasChannel.SetEntered, entered),
    setLocked: (locked) => t.send(CanvasChannel.SetLocked, locked),
    setDrag: (drag) => t.send(CanvasChannel.SetDrag, drag),
  },
  browser: {
    setBounds: (req) => t.send(BrowserChannel.SetBounds, req),
    onState: (listener) => t.on(BrowserChannel.State, (s) => listener(s as BrowserState)),
    goBack: (id) => t.send(BrowserChannel.GoBack, { id }),
    goForward: (id) => t.send(BrowserChannel.GoForward, { id }),
    reload: (id) => t.send(BrowserChannel.Reload, { id }),
    navigate: (req) => t.send(BrowserChannel.Navigate, req),
  },
  files: {
    readDir: (req) => t.invoke(FilesChannel.ReadDir, req) as Promise<FilesReadDirResult>,
    readFile: (req) => t.invoke(FilesChannel.ReadFile, req) as Promise<FilesReadFileResult>,
    write: (req) => t.invoke(FilesChannel.WriteFile, req) as Promise<FilesWriteResult>,
  },
});
