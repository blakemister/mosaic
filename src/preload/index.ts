import { contextBridge, ipcRenderer } from 'electron';
import { createMosaicApi } from './api';

// contextIsolation is on: expose only the typed, validated API — never the raw
// ipcRenderer — onto the isolated `window.mosaic`.
const api = createMosaicApi((channel, ...args) => ipcRenderer.invoke(channel, ...args));

contextBridge.exposeInMainWorld('mosaic', api);
