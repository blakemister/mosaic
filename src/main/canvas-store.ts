import { BrowserWindow } from 'electron';
import { CanvasChannel } from '@shared/types';
import { applyCanvasAction, createCanvasState, DEFAULT_BEZEL_PX } from '@shared/canvas';
import type { CanvasAction, CanvasState, DisplayGeometry, Scene } from '@shared/canvas';

/**
 * The single source of truth for the canvas world (assignments, cameras, nodes)
 * plus the physical display geometry needed to render it. Applies actions via
 * the pure reducer and broadcasts the full {@link Scene} to every window — small
 * enough that a full-snapshot push keeps pan/zoom in sync within one frame.
 */
export class CanvasStore {
  #canvas: CanvasState;
  #displays: DisplayGeometry[] = [];
  readonly #bezelPx: number;
  #onChange: (() => void) | null = null;

  constructor(initial: CanvasState = createCanvasState(), bezelPx: number = DEFAULT_BEZEL_PX) {
    this.#canvas = initial;
    this.#bezelPx = bezelPx;
  }

  /** The full scene pushed to renderers (logical canvas + physical displays + bezel). */
  get scene(): Scene {
    return { canvas: this.#canvas, displays: this.#displays, bezelPx: this.#bezelPx };
  }

  /** The logical canvas state — used by main to seed assignments/nodes. */
  get state(): CanvasState {
    return this.#canvas;
  }

  /** Register a callback fired after any canvas change (used to persist layout). */
  setOnChange(fn: () => void): void {
    this.#onChange = fn;
  }

  /** Update the physical display geometry (on launch + every hotplug) and broadcast. */
  setDisplays(displays: DisplayGeometry[]): void {
    this.#displays = displays;
    this.broadcast();
  }

  /** Apply an action; broadcast only if it actually changed the canvas. */
  dispatch(action: CanvasAction): void {
    const next = applyCanvasAction(this.#canvas, action);
    if (next === this.#canvas) return;
    this.#canvas = next;
    this.broadcast();
    this.#onChange?.();
  }

  /** Replace the whole canvas (e.g. restored from persistence) and broadcast. */
  hydrate(canvas: CanvasState): void {
    this.#canvas = canvas;
    this.broadcast();
    this.#onChange?.();
  }

  /** Push the current scene to every live window. */
  broadcast(): void {
    const scene = this.scene;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CanvasChannel.State, scene);
    }
  }
}
