/**
 * Pure, Electron-free display fingerprinting.
 *
 * A fingerprint is the *stable identity* of a physical monitor — label +
 * resolution + position — so that monitor→canvas assignments persist across
 * reboot/replug (SPEC §Baked-in defaults). Electron's numeric display `id`
 * changes between sessions, so it is deliberately excluded; so are volatile
 * runtime fields (scaleFactor, rotation can change without the monitor moving,
 * and the OS can re-enumerate ids). Only geometry + label feed the hash.
 *
 * This module imports nothing from Electron so the fingerprint logic can be
 * unit-tested under plain Node.
 */

import type { Display } from '@shared/types';

/** Fields that uniquely and stably identify a monitor across sessions. */
type FingerprintInput = Pick<Display, 'label' | 'bounds'>;

/**
 * Build a deterministic, collision-resistant fingerprint from a display's
 * label, resolution, and position. Same inputs → same string; any change to
 * label, size, or location → a different string.
 *
 * Format: `<label>@<x>,<y>:<width>x<height>`, with the label segment escaped so
 * a separator character inside a label can't forge a different display's
 * fingerprint.
 */
export const fingerprintDisplay = (d: FingerprintInput): string => {
  const { label, bounds } = d;
  const safeLabel = escapeSegment(label);
  return `${safeLabel}@${bounds.x},${bounds.y}:${bounds.width}x${bounds.height}`;
};

/**
 * Escape the field separators used by the fingerprint format so a label
 * containing `@`, `:`, `,`, `x`, or `\` cannot be made to collide with a
 * different (label, geometry) pair. Backslash is escaped first.
 */
const escapeSegment = (value: string): string =>
  value.replace(/[\\@:,x]/g, (ch) => `\\${ch}`);
