/**
 * Runtime IPC payload guards. The PTY channels (M1) validate nothing — they cast
 * via a TS annotation that erases at runtime. Every v-next channel (browser /
 * files / editor) validates its payload at the main-process boundary with these,
 * so a malformed or hostile message is rejected before it reaches a side effect
 * (a `loadURL`, an `fs` read, a `setBounds`).
 *
 * Pure and **renderer-safe**: no `node:*` imports (so `shared/` stays importable
 * by the sandboxed renderer, like `geometry.ts`). Path confinement needs
 * `node:path` and is a main-only concern, so it lives in main, not here. Uses the
 * WHATWG `URL` global, present in both main and the renderer.
 */

/** A validation failure at an IPC boundary. Thrown so a bad `invoke` rejects the
 *  renderer (surfaced, never swallowed) and a bad `send` is dropped with a reason. */
export class IpcValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IpcValidationError';
  }
}

export const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * Assert a value is an `http(s)` URL string; returns the parser-normalized href.
 * Rejects `file:`, `javascript:`, `data:`, `about:`, etc. — a browser node must
 * never be told to navigate to them. Throws {@link IpcValidationError} on failure.
 */
export const assertHttpUrl = (value: unknown): string => {
  if (typeof value !== 'string') throw new IpcValidationError('url must be a string');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new IpcValidationError(`url is not a valid absolute URL: ${value}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new IpcValidationError(`url protocol not allowed (only http/https): ${url.protocol}`);
  }
  return url.href;
};

/** Non-throwing form of {@link assertHttpUrl} — for a `will-navigate` guard. */
export const isHttpUrl = (value: unknown): boolean => {
  try {
    assertHttpUrl(value);
    return true;
  } catch {
    return false;
  }
};

/**
 * A {@link import('./canvas').DragState}: a non-empty `nodeId` plus finite world-
 * space grab offsets, OR `null` (the sentinel that ends a drag). The renderer is
 * untrusted, so the `canvas:set-drag` payload is validated here before it reaches
 * the store — a malformed drag must never strand the scene's global `drag`.
 * Structural (no import of the canvas type) to keep this module dependency-light.
 */
export const isDragState = (v: unknown): v is { nodeId: string; grabDX: number; grabDY: number } | null => {
  if (v === null) return true;
  if (typeof v !== 'object') return false;
  const d = v as Record<string, unknown>;
  return isNonEmptyString(d.nodeId) && isFiniteNumber(d.grabDX) && isFiniteNumber(d.grabDY);
};

/** The DIP rect a `WebContentsView.setBounds` consumes. */
export type DipRect = { x: number; y: number; width: number; height: number };

/** A {@link DipRect}: four finite numbers with non-negative size. Negative x/y are
 *  allowed (a node straddling a seam has a negative-x body), but a negative or
 *  non-finite width/height is never valid. */
export const isDipRect = (v: unknown): v is DipRect => {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    isFiniteNumber(r.x) &&
    isFiniteNumber(r.y) &&
    isFiniteNumber(r.width) &&
    isFiniteNumber(r.height) &&
    r.width >= 0 &&
    r.height >= 0
  );
};

/** Assert + return a {@link DipRect}, throwing {@link IpcValidationError} otherwise. */
export const assertDipRect = (v: unknown): DipRect => {
  if (!isDipRect(v)) throw new IpcValidationError(`not a valid DipRect: ${JSON.stringify(v)}`);
  return v;
};
