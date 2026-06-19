import { BrowserWindow } from 'electron';
import { CanvasChannel } from '@shared/types';
import { applyCanvasAction, createCanvasState } from '@shared/canvas';
import type { CanvasAction, CanvasState } from '@shared/canvas';

/**
 * The single source of truth for the canvas world (assignments, cameras, nodes).
 * Applies actions through the pure reducer and broadcasts the new full state to
 * every window. State is small, so a full-snapshot push is the simplest thing
 * that keeps pan/zoom in sync across a canvas's windows within one frame.
 */
export class CanvasStore {
  #state: CanvasState;

  constructor(initial: CanvasState = createCanvasState()) {
    this.#state = initial;
  }

  get state(): CanvasState {
    return this.#state;
  }

  /** Apply an action; broadcast only if it actually changed the state. */
  dispatch(action: CanvasAction): void {
    const next = applyCanvasAction(this.#state, action);
    if (next === this.#state) return;
    this.#state = next;
    this.broadcast();
  }

  /** Replace the whole state (e.g. restored from persistence) and broadcast. */
  hydrate(state: CanvasState): void {
    this.#state = state;
    this.broadcast();
  }

  /** Push the current state to every live window. */
  broadcast(): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CanvasChannel.State, this.#state);
    }
  }
}
