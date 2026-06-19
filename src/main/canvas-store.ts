import { BrowserWindow } from 'electron';
import { CanvasChannel } from '@shared/types';
import { applyCanvasAction, createCanvasState, DEFAULT_BEZEL_PX } from '@shared/canvas';
import type { CanvasAction, CanvasState, DisplayGeometry, DragState, Scene } from '@shared/canvas';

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
  #entered: boolean;
  #drag: DragState | null = null;
  #onChange: ((action: CanvasAction) => void) | null = null;

  constructor(
    initial: CanvasState = createCanvasState(),
    bezelPx: number = DEFAULT_BEZEL_PX,
    entered = false,
  ) {
    this.#canvas = initial;
    this.#bezelPx = bezelPx;
    this.#entered = entered;
  }

  /** The full scene pushed to renderers (logical canvas + physical displays + bezel + phase). */
  get scene(): Scene {
    return {
      canvas: this.#canvas,
      displays: this.#displays,
      bezelPx: this.#bezelPx,
      entered: this.#entered,
      drag: this.#drag,
    };
  }

  /** Switch the launch screen ↔ workspace for every window. */
  setEntered(entered: boolean): void {
    if (this.#entered === entered) return;
    this.#entered = entered;
    this.broadcast();
  }

  /** Begin/continue/end an in-flight cross-window node drag (pass null to end).
   *  Redundant ends are dropped — several windows can report the same release. */
  setDrag(drag: DragState | null): void {
    if (this.#drag === null && drag === null) return;
    this.#drag = drag;
    this.broadcast();
  }

  /** The logical canvas state — used by main to seed assignments/nodes. */
  get state(): CanvasState {
    return this.#canvas;
  }

  /** Register a callback fired (with the action) after any canvas change — lets
   *  main persist selectively (assignments vs cameras vs ephemeral node edits). */
  setOnChange(fn: (action: CanvasAction) => void): void {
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
    this.#onChange?.(action);
  }

  /** Push the current scene to every live window. */
  broadcast(): void {
    const scene = this.scene;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CanvasChannel.State, scene);
    }
  }
}
