import { IpcChannel } from '@shared/types';
import type { MosaicApi } from '@shared/types';

/** Minimal shape of `ipcRenderer.invoke`, injected so the wiring stays testable. */
export type Invoke = (channel: string, ...args: unknown[]) => Promise<unknown>;

/**
 * Build the `window.mosaic` API from an `invoke` transport. Pure (no Electron
 * import) so the channel mapping can be unit-tested with a mock transport.
 */
export const createMosaicApi = (invoke: Invoke): MosaicApi => ({
  ping: () => invoke(IpcChannel.Ping) as Promise<'pong'>,
});
