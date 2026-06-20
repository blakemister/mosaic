import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fromFingerprintAssignments,
  loadLayout,
  saveLayout,
  toFingerprintAssignments,
} from '../../src/main/persistence';

describe('fingerprint assignment conversion', () => {
  it('maps live ids → fingerprints and back across a restart that changed the ids', () => {
    const fingerprintOf = (id: string): string | undefined =>
      ({ '100': 'fp-A', '200': 'fp-B' })[id];
    const byFp = toFingerprintAssignments({ '100': 'main', '200': 'other' }, fingerprintOf);
    expect(byFp).toEqual({ 'fp-A': 'main', 'fp-B': 'other' });

    // After a restart the same monitors report NEW ids but identical fingerprints.
    const restored = fromFingerprintAssignments(byFp, [
      { id: '900', fingerprint: 'fp-A' },
      { id: '901', fingerprint: 'fp-B' },
    ]);
    expect(restored).toEqual({ '900': 'main', '901': 'other' });
  });

  it('drops displays whose fingerprint has no saved assignment', () => {
    const restored = fromFingerprintAssignments({ 'fp-A': 'main' }, [
      { id: '1', fingerprint: 'fp-A' },
      { id: '2', fingerprint: 'fp-unknown' },
    ]);
    expect(restored).toEqual({ '1': 'main' });
  });

  it('on a fingerprint collision the last assignment wins and a warning is surfaced', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Two monitors (cloned displays / empty labels) resolve to one fingerprint —
    // both can't be saved, so the last write wins instead of silently dropping one.
    const byFp = toFingerprintAssignments({ a: 'main', b: 'other' }, () => 'fp-dup');
    expect(byFp).toEqual({ 'fp-dup': 'other' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('fingerprint collision'));
    warn.mockRestore();
  });
});

describe('layout file IO', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mosaic-persist-'));

  it('round-trips a saved layout', () => {
    const path = join(dir, 'layout.json');
    saveLayout(path, {
      assignmentsByFingerprint: { 'fp-A': 'main' },
      cameras: { main: { panX: 10, panY: 20, zoom: 2 } },
    });
    const loaded = loadLayout(path);
    expect(loaded?.assignmentsByFingerprint).toEqual({ 'fp-A': 'main' });
    expect(loaded?.cameras.main).toEqual({ panX: 10, panY: 20, zoom: 2 });
  });

  it('returns null for a missing file', () => {
    expect(loadLayout(join(dir, 'nope.json'))).toBeNull();
  });

  it('returns null for a corrupt file', () => {
    const path = join(dir, 'corrupt.json');
    writeFileSync(path, '{ not valid json', 'utf8');
    expect(loadLayout(path)).toBeNull();
  });

  it('rejects a syntactically valid file with an unrecognized version', () => {
    const path = join(dir, 'v0.json');
    writeFileSync(path, JSON.stringify({ version: 0, assignmentsByFingerprint: { 'fp-A': 'main' } }), 'utf8');
    expect(loadLayout(path)).toBeNull(); // version migration safety
  });

  it('rejects a file missing assignmentsByFingerprint', () => {
    const path = join(dir, 'no-assignments.json');
    writeFileSync(path, JSON.stringify({ version: 1, cameras: {} }), 'utf8');
    expect(loadLayout(path)).toBeNull();
  });
});
