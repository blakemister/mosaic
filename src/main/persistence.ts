import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Camera } from '@shared/geometry';

const VERSION = 1;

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

/** Read the layout file. Null if missing; warns + null if corrupt/unknown shape. */
export const loadLayout = (path: string): PersistedLayout | null => {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return null; // no file yet — fresh start
  }
  try {
    const data = JSON.parse(raw) as Partial<PersistedLayout>;
    if (data.version === VERSION && data.assignmentsByFingerprint && typeof data.assignmentsByFingerprint === 'object') {
      return {
        version: VERSION,
        assignmentsByFingerprint: data.assignmentsByFingerprint,
        cameras: data.cameras ?? {},
      };
    }
    console.warn('Mosaic: ignoring layout file with unrecognized version/shape');
    return null;
  } catch {
    console.warn('Mosaic: ignoring corrupt layout file');
    return null;
  }
};

/** Write the layout file atomically (temp file + rename) so a crash mid-write
 *  can't truncate the live file. */
export const saveLayout = (path: string, layout: Omit<PersistedLayout, 'version'>): void => {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: VERSION, ...layout }, null, 2), 'utf8');
  renameSync(tmp, path);
};
