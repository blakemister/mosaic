import { describe, it, expect } from 'vitest';
import { fingerprintDisplay } from '../../src/main/display-fingerprint';
import type { Display } from '../../src/shared/types';

// Imports ONLY the pure fingerprint module + shared types — never
// display-manager.ts, which pulls in Electron and would break this Node test.

/** Build a display fixture; override only the fields a case cares about. */
const display = (over: Partial<Display> = {}): Display => ({
  id: '1',
  label: 'DELL U2720Q',
  bounds: { x: 0, y: 0, width: 3840, height: 2160 },
  scaleFactor: 1.5,
  rotation: 0,
  fingerprint: '',
  ...over,
});

describe('fingerprintDisplay', () => {
  describe('stability — same identity yields the same fingerprint', () => {
    it('is deterministic across calls', () => {
      const d = display();
      expect(fingerprintDisplay(d)).toBe(fingerprintDisplay(d));
    });

    it('ignores volatile fields (id, scaleFactor, rotation) and the prior fingerprint', () => {
      const before = fingerprintDisplay(display());
      const after = fingerprintDisplay(
        display({ id: '99', scaleFactor: 2, rotation: 90, fingerprint: 'stale' }),
      );
      expect(after).toBe(before);
    });
  });

  describe('discrimination — a different identity yields a different fingerprint', () => {
    it('changes when the label changes', () => {
      expect(fingerprintDisplay(display({ label: 'LG 27GP' }))).not.toBe(
        fingerprintDisplay(display()),
      );
    });

    it('changes when the position changes', () => {
      expect(fingerprintDisplay(display({ bounds: { x: 3840, y: 0, width: 3840, height: 2160 } }))).not.toBe(
        fingerprintDisplay(display()),
      );
    });

    it('changes when the resolution changes', () => {
      expect(fingerprintDisplay(display({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }))).not.toBe(
        fingerprintDisplay(display()),
      );
    });

    it('distinguishes two displays of the same model placed side by side', () => {
      const left = display({ label: 'DELL U2720Q', bounds: { x: 0, y: 0, width: 3840, height: 2160 } });
      const right = display({ label: 'DELL U2720Q', bounds: { x: 3840, y: 0, width: 3840, height: 2160 } });
      expect(fingerprintDisplay(left)).not.toBe(fingerprintDisplay(right));
    });

    it('cannot be forged by separator characters embedded in a label', () => {
      // A naive `${label}@${x},${y}:${w}x${h}` join would let a crafted label
      // collide with a different (label, geometry) pair. Escaping prevents it.
      const crafted = display({ label: 'X@0,0:3840x2160', bounds: { x: 1, y: 1, width: 1, height: 1 } });
      const real = display({ label: 'X', bounds: { x: 0, y: 0, width: 3840, height: 2160 } });
      expect(fingerprintDisplay(crafted)).not.toBe(fingerprintDisplay(real));
    });
  });
});
