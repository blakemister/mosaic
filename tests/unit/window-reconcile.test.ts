import { describe, it, expect } from 'vitest';
import { reconcileWindows } from '../../src/main/window-reconcile';
import type { Display, DisplaySet } from '../../src/shared/types';

const display = (id: string, x = 0): Display => ({
  id,
  label: `Monitor ${id}`,
  bounds: { x, y: 0, width: 1920, height: 1080 },
  scaleFactor: 1,
  rotation: 0,
  fingerprint: `fp-${id}`,
});

const setOf = (...displays: Display[]): DisplaySet => ({
  displays,
  primaryFingerprint: displays[0]?.fingerprint ?? null,
});

describe('reconcileWindows', () => {
  it('creates a window for every display when none exist yet', () => {
    const { toCreate, toRePin, toDestroy } = reconcileWindows([], setOf(display('1'), display('2', 1920)));
    expect(toCreate.map((d) => d.id)).toEqual(['1', '2']);
    expect(toRePin).toEqual([]);
    expect(toDestroy).toEqual([]);
  });

  it('re-pins displays that already have a window', () => {
    const { toCreate, toRePin, toDestroy } = reconcileWindows(['1', '2'], setOf(display('1'), display('2', 1920)));
    expect(toCreate).toEqual([]);
    expect(toRePin.map((d) => d.id)).toEqual(['1', '2']);
    expect(toDestroy).toEqual([]);
  });

  it('destroys windows whose display was unplugged', () => {
    const { toCreate, toRePin, toDestroy } = reconcileWindows(['1', '2'], setOf(display('1')));
    expect(toCreate).toEqual([]);
    expect(toRePin.map((d) => d.id)).toEqual(['1']);
    expect(toDestroy).toEqual(['2']);
  });

  it('handles a mixed hotplug: add one, keep one, remove one', () => {
    const { toCreate, toRePin, toDestroy } = reconcileWindows(['1', '2'], setOf(display('1'), display('3', 3840)));
    expect(toCreate.map((d) => d.id)).toEqual(['3']);
    expect(toRePin.map((d) => d.id)).toEqual(['1']);
    expect(toDestroy).toEqual(['2']);
  });

  it('is a re-pin only for an unchanged set (nothing to add/remove)', () => {
    const { toCreate, toRePin, toDestroy } = reconcileWindows(['1'], setOf(display('1')));
    expect(toCreate).toEqual([]);
    expect(toRePin.map((d) => d.id)).toEqual(['1']); // the unchanged display is re-pinned, not ignored
    expect(toDestroy).toEqual([]);
  });
});
