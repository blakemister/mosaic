import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Camera } from '@shared/geometry';
import { isBaseNodeShape } from '@shared/canvas';
import type { BaseNode, CanvasNode } from '@shared/canvas';
import { isFiniteNumber, isHttpUrl, isNonEmptyString } from '@shared/ipc-guards';

/**
 * Persisted-layout schema version. v1 persisted only assignments + cameras; v2
 * adds `nodes` (so a browser url / files cwd / editor path survives a restart).
 * Bumping this is back-compat ONLY because {@link loadLayout} is a per-version
 * ladder that ACCEPTS a v1 file — never a reject-on-mismatch (that would wipe
 * every existing user's assignments).
 */
const VERSION = 2;

/**
 * The persisted canvas layout. Assignments are keyed by the stable display
 * **fingerprint** (label + resolution + position), not Electron's volatile
 * numeric id, so monitor→canvas mappings survive reboot/replug.
 */
export type PersistedLayout = {
  version: number;
  /** display fingerprint → canvas id. */
  assignmentsByFingerprint: Record<string, string>;
  /** canvas id → camera. */
  cameras: Record<string, Camera>;
  /** Nodes at world coords, kind-tagged. New in v2 (v1 persisted no nodes). */
  nodes: CanvasNode[];
};

/** Live assignments (displayId→canvasId) → fingerprint-keyed for persistence. */
export const toFingerprintAssignments = (
  assignments: Record<string, string>,
  fingerprintOf: (displayId: string) => string | undefined,
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [displayId, canvasId] of Object.entries(assignments)) {
    const fingerprint = fingerprintOf(displayId);
    if (!fingerprint) continue;
    if (out[fingerprint] !== undefined && out[fingerprint] !== canvasId) {
      // Two monitors share a fingerprint (e.g. cloned displays, empty labels) —
      // their assignments can't both be saved. Surface it instead of silently dropping one.
      console.warn(`Mosaic: display fingerprint collision "${fingerprint}" — assignment ${out[fingerprint]} overwritten by ${canvasId}`);
    }
    out[fingerprint] = canvasId;
  }
  return out;
};

/** Saved fingerprint assignments → current display ids (matched by fingerprint). */
export const fromFingerprintAssignments = (
  byFingerprint: Record<string, string>,
  displays: ReadonlyArray<{ id: string; fingerprint: string }>,
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const display of displays) {
    const canvasId = byFingerprint[display.fingerprint];
    if (canvasId) out[display.id] = canvasId;
  }
  return out;
};

/**
 * Validate + coerce one persisted node. Returns null (dropping it, fail-soft) for
 * a structurally invalid node or a typed variant missing its own field. A node
 * with a MISSING or UNKNOWN `kind` is coerced to a terminal (the legacy/untyped
 * case — keeps the user's pane rather than discarding it).
 */
const coerceNode = (raw: unknown): CanvasNode | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!isBaseNodeShape(r)) return null;
  // Narrowed by the shape check above; the base is re-built (typed) for the spread.
  const base: BaseNode = {
    id: r.id as string,
    canvasId: r.canvasId as string,
    x: r.x as number,
    y: r.y as number,
    width: r.width as number,
    height: r.height as number,
  };
  const ptyId = isNonEmptyString(r.ptyId) ? r.ptyId : base.id;
  switch (r.kind) {
    case 'browser':
      // Validate the url on RESTORE too, not just at the IPC boundary: a tampered
      // layout.json must never make a browser node load file:// or javascript:.
      if (isNonEmptyString(r.url) && isHttpUrl(r.url)) return { ...base, kind: 'browser', url: r.url };
      console.warn(`Mosaic: dropping browser node ${base.id} with missing or non-http(s) url`);
      return null;
    case 'files':
      // '' is valid (the sentinel for "the allowed root"), so accept any string cwd.
      if (typeof r.cwd === 'string') return { ...base, kind: 'files', cwd: r.cwd };
      console.warn(`Mosaic: dropping files node ${base.id} with a non-string cwd`);
      return null;
    case 'editor':
      return isNonEmptyString(r.path) ? { ...base, kind: 'editor', path: r.path } : { ...base, kind: 'editor' };
    case 'terminal':
      return { ...base, kind: 'terminal', ptyId };
    default:
      if (r.kind !== undefined)
        console.warn(`Mosaic: node ${base.id} has unknown kind ${JSON.stringify(r.kind)}; treating as terminal`);
      return { ...base, kind: 'terminal', ptyId };
  }
};

/** Validate + coerce a persisted nodes array (drops malformed entries). */
const migrateNodes = (raw: unknown): CanvasNode[] => {
  if (!Array.isArray(raw)) return [];
  const out: CanvasNode[] = [];
  for (const item of raw) {
    const node = coerceNode(item);
    if (node) out.push(node);
  }
  return out;
};

/** Keep only `fingerprint → canvasId` entries that are both non-empty strings — a
 *  tampered/legacy layout could carry a non-string assignment value, which would
 *  later restore a bogus canvas id (or crash a string op) if cast through. The
 *  caller has already rejected a non-object/array map (else the launch screen is
 *  suppressed over an empty workspace); this filters the surviving entries. */
const coerceAssignments = (raw: Record<string, unknown>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (isNonEmptyString(k) && isNonEmptyString(v)) out[k] = v;
  }
  return out;
};

/** Drop a non-object/array `cameras` map and any camera with a non-finite field —
 *  an unvalidated `panX:"x"`/`Infinity` would silently void the CSS transform. */
const coerceCameras = (raw: unknown): Record<string, Camera> => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, Camera> = {};
  for (const [canvasId, cam] of Object.entries(raw)) {
    if (typeof cam !== 'object' || cam === null) continue;
    const c = cam as Record<string, unknown>;
    if (isFiniteNumber(c.panX) && isFiniteNumber(c.panY) && isFiniteNumber(c.zoom)) {
      out[canvasId] = { panX: c.panX, panY: c.panY, zoom: c.zoom };
    }
  }
  return out;
};

/**
 * Read the layout file. Null if missing/corrupt/unknown-version. A **per-version
 * migration ladder**, NOT reject-on-mismatch: a v1 file is upgraded in place to
 * v2 (assignments + cameras preserved, nodes defaulted/migrated) — returning null
 * for a v1 file would wipe every existing user's layout on upgrade.
 */
export const loadLayout = (path: string): PersistedLayout | null => {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return null; // no file yet — fresh start
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    console.warn('Mosaic: ignoring corrupt layout file');
    return null;
  }
  if (typeof data !== 'object' || data === null) {
    console.warn('Mosaic: ignoring layout file with unrecognized shape');
    return null;
  }
  const d = data as { version?: unknown; assignmentsByFingerprint?: unknown; cameras?: unknown; nodes?: unknown };
  // An array also satisfies `typeof === 'object'` — reject it explicitly, else it
  // would cast to a Record with numeric keys, restoring NO assignments while
  // `saved !== null` suppresses the launch screen (a silently-empty workspace).
  if (
    !d.assignmentsByFingerprint ||
    typeof d.assignmentsByFingerprint !== 'object' ||
    Array.isArray(d.assignmentsByFingerprint)
  ) {
    console.warn('Mosaic: ignoring layout file with unrecognized version/shape');
    return null;
  }
  if (d.version !== 1 && d.version !== VERSION) {
    console.warn(`Mosaic: ignoring layout file with unrecognized version ${JSON.stringify(d.version)}`);
    return null;
  }
  // v1 has no `nodes` key → migrateNodes(undefined) === []. v2 → validate + coerce.
  return {
    version: VERSION,
    assignmentsByFingerprint: coerceAssignments(d.assignmentsByFingerprint as Record<string, unknown>),
    cameras: coerceCameras(d.cameras),
    nodes: migrateNodes(d.nodes),
  };
};

/** Write the layout file atomically (temp file + rename) so a crash mid-write
 *  can't truncate the live file. `nodes` is optional (defaults to none). */
export const saveLayout = (
  path: string,
  layout: Omit<PersistedLayout, 'version' | 'nodes'> & { nodes?: readonly CanvasNode[] },
): void => {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  const body: PersistedLayout = {
    version: VERSION,
    assignmentsByFingerprint: layout.assignmentsByFingerprint,
    cameras: layout.cameras,
    nodes: [...(layout.nodes ?? [])],
  };
  writeFileSync(tmp, JSON.stringify(body, null, 2), 'utf8');
  renameSync(tmp, path);
};
