/**
 * The one IPC contract. Imported by main, preload, and renderer so both ends
 * of every channel stay in lockstep. Channel names live here; message payload
 * types are added incrementally as each slice needs them (PTY in M1, Display /
 * Canvas / Assignment in M2 / M3).
 */

/** Renderer→main request/response channels (ipcRenderer.invoke / ipcMain.handle). */
export const IpcChannel = {
  /** Liveness round-trip used by the smoke test. */
  Ping: 'mosaic:ping',
} as const;

export type IpcChannelName = (typeof IpcChannel)[keyof typeof IpcChannel];

/** The typed surface the preload exposes on `window.mosaic`. */
export type MosaicApi = {
  ping: () => Promise<'pong'>;
};
