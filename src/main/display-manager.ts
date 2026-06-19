import { screen, type Display as ElectronDisplay } from 'electron';
import type { Display, DisplaySet } from '@shared/types';
import { fingerprintDisplay } from './display-fingerprint';

/**
 * Owns display detection. Reads Electron's `screen` on construction, normalizes
 * every native display into our {@link DisplaySet}, and re-emits a fresh set
 * whenever the OS layout changes (`display-added` / `display-removed` /
 * `display-metrics-changed`).
 *
 * All Electron usage is confined to this file so the rest of the display layer
 * (fingerprinting, types) stays Node-testable. Call {@link dispose} to detach
 * the `screen` listeners — the manager is leak-free as long as that is honored.
 */
export class DisplayManager {
  #current: DisplaySet;
  readonly #listeners = new Set<DisplaySetListener>();

  /** Bound once so the same reference is used to add and later remove it. */
  readonly #onScreenChange = (): void => this.#refresh();

  constructor() {
    this.#current = readDisplaySet();
    screen.on('display-added', this.#onScreenChange);
    screen.on('display-removed', this.#onScreenChange);
    screen.on('display-metrics-changed', this.#onScreenChange);
  }

  /** The most recently computed display set. */
  get displaySet(): DisplaySet {
    return this.#current;
  }

  /**
   * Subscribe to display-set changes. The listener fires on every OS layout
   * change with the new normalized set. Returns an unsubscribe function.
   */
  onChange(listener: DisplaySetListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Detach all `screen` listeners and drop subscribers. Idempotent. */
  dispose(): void {
    screen.removeListener('display-added', this.#onScreenChange);
    screen.removeListener('display-removed', this.#onScreenChange);
    screen.removeListener('display-metrics-changed', this.#onScreenChange);
    this.#listeners.clear();
  }

  /** Re-read the OS layout and notify subscribers with the fresh set. */
  #refresh(): void {
    this.#current = readDisplaySet();
    for (const listener of this.#listeners) {
      listener(this.#current);
    }
  }
}

/** Notified with the new normalized set on every display-layout change. */
export type DisplaySetListener = (set: DisplaySet) => void;

/** Read Electron's current display layout into a normalized, sorted set. */
const readDisplaySet = (): DisplaySet => {
  const injected = injectedDisplaySet();
  if (injected) return injected;

  const primaryId = screen.getPrimaryDisplay().id;
  const displays = screen
    .getAllDisplays()
    .map(toDisplay)
    .sort(byBounds);

  const primary = displays.find((d) => d.id === String(primaryId));

  return { displays, primaryFingerprint: primary?.fingerprint ?? null };
};

/**
 * Test-only display override. Set `MOSAIC_FAKE_DISPLAYS` to a JSON array of
 * `{ id, label?, bounds, scaleFactor, rotation? }` to drive the app from a
 * synthetic monitor layout (e.g. a mixed-DPI 3-monitor rig) on a single-display
 * machine. The first entry is treated as primary. Returns null when unset.
 */
const injectedDisplaySet = (): DisplaySet | null => {
  const raw = process.env.MOSAIC_FAKE_DISPLAYS;
  if (!raw) return null;
  const specs = JSON.parse(raw) as Array<{
    id: string | number;
    label?: string;
    bounds: { x: number; y: number; width: number; height: number };
    scaleFactor: number;
    rotation?: number;
  }>;
  const displays = specs
    .map((s) => {
      const base = {
        id: String(s.id),
        label: s.label ?? `Fake ${s.id}`,
        bounds: s.bounds,
        scaleFactor: s.scaleFactor,
        rotation: s.rotation ?? 0,
      };
      return { ...base, fingerprint: fingerprintDisplay(base) };
    })
    .sort(byBounds);
  return { displays, primaryFingerprint: displays[0]?.fingerprint ?? null };
};

/** Map one Electron display onto our normalized {@link Display}, with fingerprint. */
const toDisplay = (d: ElectronDisplay): Display => {
  const base = {
    id: String(d.id),
    label: d.label,
    bounds: {
      x: d.bounds.x,
      y: d.bounds.y,
      width: d.bounds.width,
      height: d.bounds.height,
    },
    scaleFactor: d.scaleFactor,
    rotation: d.rotation,
  };
  return { ...base, fingerprint: fingerprintDisplay(base) };
};

/** Stable order: leftmost first, then topmost — matches the desktop arrangement. */
const byBounds = (a: Display, b: Display): number =>
  a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y;
