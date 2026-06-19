import { CanvasChannel, IpcChannel, PtyChannel } from '@shared/types';
import type { MosaicApi, PtyData, PtyExit, Unsubscribe } from '@shared/types';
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
    kill: (msg) => t.send(PtyChannel.Kill, msg),
    onData: (listener) => t.on(PtyChannel.Data, (...args) => listener(args[0] as PtyData)),
    onExit: (listener) => t.on(PtyChannel.Exit, (...args) => listener(args[0] as PtyExit)),
  },
  canvas: {
    getState: () => t.invoke(CanvasChannel.GetState) as Promise<Scene>,
    dispatch: (action) => t.send(CanvasChannel.Action, action),
    onState: (listener) => t.on(CanvasChannel.State, (...args) => listener(args[0] as Scene)),
    setEntered: (entered) => t.send(CanvasChannel.SetEntered, entered),
    setDrag: (drag) => t.send(CanvasChannel.SetDrag, drag),
  },
});
