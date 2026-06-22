import { applyCanvasAction, createCanvasState, DEFAULT_BEZEL_PX } from '@shared/canvas';
import type { CanvasAction, CanvasState, DisplayGeometry, DragState, Scene } from '@shared/canvas';

/**
 * Pushes the full scene to every renderer. Injected (rather than importing
 * Electron here) so the store stays dependency-free and unit-testable — the real
 * sink, the BrowserWindow fan-out, is wired in main.
 */
export type SceneSink = (scene: Scene) => void;

/**
 * The single source of truth for the canvas world (assignments, cameras, nodes)
 * plus the physical display geometry needed to render it. Applies actions via
 * the pure reducer and pushes the full {@link Scene} through the injected sink —
 * small enough that a full-snapshot push keeps pan/zoom in sync within one frame.
 */
export class CanvasStore {
  #canvas: CanvasState;
  #displays: DisplayGeometry[] = [];
  readonly #bezelPx: number;
  #entered: boolean;
  #locked: boolean;
  #drag: DragState | null = null;
  #onChange: ((action: CanvasAction) => void) | null = null;
  readonly #send: SceneSink;
  /** While > 0, broadcasts are suspended (see {@link batch}); #dirty tracks a pending push. */
  #suspend = 0;
  #dirty = false;

  constructor(
    send: SceneSink,
    initial: CanvasState = createCanvasState(),
    bezelPx: number = DEFAULT_BEZEL_PX,
    entered = false,
    locked = false,
  ) {
    this.#send = send;
    this.#canvas = initial;
    this.#bezelPx = bezelPx;
    this.#entered = entered;
    this.#locked = locked;
  }

  /** The full scene pushed to renderers (logical canvas + physical displays + bezel + phase). */
  get scene(): Scene {
    return {
      canvas: this.#canvas,
      displays: this.#displays,
      bezelPx: this.#bezelPx,
      entered: this.#entered,
      locked: this.#locked,
      drag: this.#drag,
    };
  }

  /** Switch the launch screen ↔ workspace for every window. */
  setEntered(entered: boolean): void {
    if (this.#entered === entered) return;
    this.#entered = entered;
    this.broadcast();
  }

  /** Lock/unlock the fixed "default desktop" for every window. A trivial bool
   *  flip — the pre-lock camera snapshot/restore lives renderer-side (D3), so the
   *  store stays a pure mirror of one boolean. Redundant flips are dropped. */
  setLocked(locked: boolean): void {
    if (this.#locked === locked) return;
    this.#locked = locked;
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

  /**
   * Coalesce a burst of changes into ONE broadcast. Launch/hotplug runs
   * restore→ensure→seed→setDisplays back to back; without this each step fans out
   * its own full-Scene snapshot (~2N+1 for N monitors), several of them
   * transiently inconsistent. Inside `fn`, broadcasts are suspended and one push
   * is sent at the end iff anything actually changed. The per-action `onChange`
   * (persistence) still fires per change — only the renderer push is coalesced.
   */
  batch(fn: () => void): void {
    this.#suspend += 1;
    try {
      fn();
    } finally {
      this.#suspend -= 1;
    }
    if (this.#suspend === 0 && this.#dirty) {
      this.#dirty = false;
      this.#send(this.scene);
    }
  }

  /** Push the current scene to every live window (deferred while batching). */
  broadcast(): void {
    if (this.#suspend > 0) {
      this.#dirty = true;
      return;
    }
    this.#send(this.scene);
  }
}
