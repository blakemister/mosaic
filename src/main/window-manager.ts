import { join } from 'node:path';
import { BrowserWindow } from 'electron';
import type { Display, DisplaySet } from '@shared/types';
import type { DisplayManager } from './display-manager';
import { reconcileWindows } from './window-reconcile';

/** Path to the compiled preload bundle, resolved relative to the built main file. */
const PRELOAD_PATH = join(__dirname, '../preload/index.js');
/** Path to the packaged renderer entry, resolved relative to the built main file. */
const RENDERER_FILE = join(__dirname, '../renderer/index.html');

/**
 * The secure renderer settings every Mosaic window must share. Terminals run
 * arbitrary commands, so the sandbox is non-negotiable (SPEC §Boundaries):
 * contextIsolation on, nodeIntegration off, sandbox on, and only the typed
 * preload API is exposed. Mirrors the original single-window config in
 * index.ts so every monitor's window is equally locked down.
 */
const SECURE_WEB_PREFERENCES = {
  preload: PRELOAD_PATH,
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
} as const;

/**
 * One frameless `BrowserWindow` per physical monitor, each pinned to exactly
 * fill that monitor's bounds, driven by the {@link DisplayManager}.
 *
 * The DisplayManager re-emits the *entire* normalized {@link DisplaySet} on
 * every OS layout change (added / removed / metrics-changed), so this manager
 * does not need per-event handlers: it diffs the current windows against the
 * desired set in {@link sync} and reconciles. That single reconcile path keeps
 * the three hotplug cases uniform and restart-free:
 *
 *  - a display present in the set but with no window  → create + pin
 *  - a display whose window exists                    → re-pin via `setBounds`
 *  - a window whose display left the set              → close/destroy + forget
 *
 * Each window is told its `displayId` through a URL parameter (not a new IPC
 * channel) so the renderer can read it from `location.search` without touching
 * the IPC contract.
 */
export class WindowManager {
  /** displayId → its pinned window. The authoritative map of live windows. */
  readonly #windows = new Map<string, BrowserWindow>();
  #unsubscribe: (() => void) | null = null;

  /**
   * Begin tracking `manager`: sync windows to its current set immediately, then
   * re-sync on every display-layout change. Returns nothing; call {@link dispose}
   * to stop tracking and close all windows.
   */
  start(manager: DisplayManager): void {
    this.#unsubscribe = manager.onChange((set) => this.sync(set));
    this.sync(manager.displaySet);
  }

  /** Live windows, keyed by displayId. Exposed read-only for tests/diagnostics. */
  get windows(): ReadonlyMap<string, BrowserWindow> {
    return this.#windows;
  }

  /**
   * Reconcile the live windows to `set`: create+pin missing windows, re-pin
   * existing ones to their (possibly moved/resized) bounds, and close+forget
   * windows whose display has gone. Safe to call repeatedly; idempotent for an
   * unchanged set.
   */
  sync(set: DisplaySet): void {
    const { toCreate, toRePin, toDestroy } = reconcileWindows(this.#windows.keys(), set);

    for (const displayId of toDestroy) {
      const win = this.#windows.get(displayId);
      this.#windows.delete(displayId);
      if (win && !win.isDestroyed()) win.destroy();
    }

    for (const display of toRePin) {
      const win = this.#windows.get(display.id);
      // A re-pin target whose window was lost (e.g. user-closed) is recreated.
      if (win && !win.isDestroyed()) this.#pin(win, display);
      else this.#create(display);
    }

    for (const display of toCreate) this.#create(display);
  }

  /** Close every window and detach from the DisplayManager. Idempotent. */
  dispose(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    for (const win of this.#windows.values()) {
      if (!win.isDestroyed()) win.destroy();
    }
    this.#windows.clear();
  }

  /** Create a frameless window for `display`, pin it, load the renderer, track it. */
  #create(display: Display): void {
    const win = new BrowserWindow({
      ...boundsOf(display),
      frame: false,
      show: false,
      backgroundColor: '#0b0d12',
      webPreferences: { ...SECURE_WEB_PREFERENCES },
    });

    this.#windows.set(display.id, win);

    // Drop the window from the map if it closes by any path (OS, user, crash)
    // so the map never holds a destroyed window and a later replug re-creates it.
    win.on('closed', () => {
      if (this.#windows.get(display.id) === win) this.#windows.delete(display.id);
    });

    win.once('ready-to-show', () => win.show());
    this.#load(win, display.id);
  }

  /**
   * Pin `win` to fill `display`'s bounds. Called on create and on every
   * metrics-changed so a monitor that moves or is rescaled keeps its window
   * exactly covering it (mixed-DPI bounds are DIP in the virtual-desktop space,
   * which is exactly what `setBounds` expects — see SPEC §How it uses the
   * native display layer #2).
   */
  #pin(win: BrowserWindow, display: Display): void {
    win.setBounds(boundsOf(display));
  }

  /**
   * Load the renderer for `win`, passing its `displayId` so the renderer knows
   * which monitor it belongs to — *without* changing the IPC contract. electron-vite
   * injects the dev-server URL in `dev` (append the id as a query param); the
   * packaged app loads the built file (use the `query` option, which appends the
   * same `?displayId=` search string to the file URL).
   */
  #load(win: BrowserWindow, displayId: string): void {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl) {
      const url = new URL(devUrl);
      url.searchParams.set('displayId', displayId);
      void win.loadURL(url.toString());
    } else {
      void win.loadFile(RENDERER_FILE, { query: { displayId } });
    }
  }
}

/** A display's bounds as the `{ x, y, width, height }` BrowserWindow expects. */
const boundsOf = (display: Display): { x: number; y: number; width: number; height: number } => ({
  x: display.bounds.x,
  y: display.bounds.y,
  width: display.bounds.width,
  height: display.bounds.height,
});
