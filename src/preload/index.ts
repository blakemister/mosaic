import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { createMosaicApi, type IpcTransport } from './api';
import type { Unsubscribe } from '@shared/types';

// contextIsolation is on: expose only the typed, validated API — never the raw
// ipcRenderer — onto the isolated `window.mosaic`.
const transport: IpcTransport = {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  send: (channel, ...args) => ipcRenderer.send(channel, ...args),
  on: (channel, listener): Unsubscribe => {
    const handler = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...args);
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  },
};

contextBridge.exposeInMainWorld('mosaic', createMosaicApi(transport));
