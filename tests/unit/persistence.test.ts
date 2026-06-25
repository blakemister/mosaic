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
import type { CanvasNode } from '../../src/shared/canvas';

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

describe('migration ladder (v1 → v2)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mosaic-migrate-'));

  it('ACCEPTS a v1 file (never null) and upgrades it to v2 — assignments + cameras intact, nodes empty', () => {
    // A real v1 file: assignments + cameras, NO `nodes` key (v1 never persisted nodes).
    // Returning null here would wipe every existing user's layout on upgrade.
    const path = join(dir, 'v1.json');
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        assignmentsByFingerprint: { 'fp-A': 'main', 'fp-B': 'other' },
        cameras: { main: { panX: 12, panY: -8, zoom: 2 } },
      }),
      'utf8',
    );
    // Absolute, hand-computed expected v2 object — NOT a save→load round-trip.
    expect(loadLayout(path)).toEqual({
      version: 2,
      assignmentsByFingerprint: { 'fp-A': 'main', 'fp-B': 'other' },
      cameras: { main: { panX: 12, panY: -8, zoom: 2 } },
      nodes: [],
    });
  });

  it('coerces a legacy node with NO `kind` to a terminal, keeping its exact id/ptyId/geometry', () => {
    // A hand-edited v1 carrying an untyped node — the coercion the spec calls out (criterion #7).
    const path = join(dir, 'v1-untyped-node.json');
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        assignmentsByFingerprint: { 'fp-A': 'main' },
        cameras: {},
        nodes: [{ id: 'term-7', canvasId: 'main', x: 40, y: 40, width: 800, height: 480, ptyId: 'term-7' }],
      }),
      'utf8',
    );
    expect(loadLayout(path)?.nodes).toEqual([
      { kind: 'terminal', id: 'term-7', canvasId: 'main', x: 40, y: 40, width: 800, height: 480, ptyId: 'term-7' },
    ]);
  });

  it('round-trips a v2 layout with a typed browser node (absolute)', () => {
    const path = join(dir, 'v2.json');
    const browser: CanvasNode = {
      kind: 'browser',
      id: 'b1',
      canvasId: 'main',
      x: 100,
      y: 50,
      width: 1000,
      height: 700,
      url: 'https://anthropic.com/',
    };
    saveLayout(path, { assignmentsByFingerprint: { 'fp-A': 'main' }, cameras: {}, nodes: [browser] });
    const loaded = loadLayout(path);
    expect(loaded?.version).toBe(2);
    expect(loaded?.nodes).toEqual([browser]);
  });

  it('drops a malformed node (browser with no url) but keeps the valid ones (fail-soft)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const path = join(dir, 'v2-malformed.json');
    writeFileSync(
      path,
      JSON.stringify({
        version: 2,
        assignmentsByFingerprint: { 'fp-A': 'main' },
        cameras: {},
        nodes: [
          { kind: 'browser', id: 'bad', canvasId: 'main', x: 0, y: 0, width: 800, height: 480 }, // no url
          { kind: 'terminal', id: 't-ok', canvasId: 'main', x: 0, y: 0, width: 800, height: 480, ptyId: 't-ok' },
        ],
      }),
      'utf8',
    );
    expect(loadLayout(path)?.nodes).toEqual([
      { kind: 'terminal', id: 't-ok', canvasId: 'main', x: 0, y: 0, width: 800, height: 480, ptyId: 't-ok' },
    ]);
    warn.mockRestore();
  });

  it('rejects an array assignmentsByFingerprint (an array passes typeof "object" but would empty the workspace)', () => {
    const path = join(dir, 'array-assignments.json');
    writeFileSync(path, JSON.stringify({ version: 2, assignmentsByFingerprint: ['main', 'other'], cameras: {} }), 'utf8');
    expect(loadLayout(path)).toBeNull();
  });

  it('drops a persisted browser node with a non-http(s) url (file:// / javascript:), keeping only valid ones', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const path = join(dir, 'v2-hostile-url.json');
    writeFileSync(
      path,
      JSON.stringify({
        version: 2,
        assignmentsByFingerprint: { 'fp-A': 'main' },
        cameras: {},
        nodes: [
          { kind: 'browser', id: 'evil', canvasId: 'main', x: 0, y: 0, width: 800, height: 480, url: 'file:///C:/Windows/x' },
          { kind: 'browser', id: 'js', canvasId: 'main', x: 0, y: 0, width: 800, height: 480, url: 'javascript:alert(1)' },
          { kind: 'browser', id: 'ok', canvasId: 'main', x: 0, y: 0, width: 800, height: 480, url: 'https://example.com/' },
        ],
      }),
      'utf8',
    );
    expect(loadLayout(path)?.nodes).toEqual([
      { kind: 'browser', id: 'ok', canvasId: 'main', x: 0, y: 0, width: 800, height: 480, url: 'https://example.com/' },
    ]);
    warn.mockRestore();
  });

  it('drops an assignment whose value is not a non-empty string, keeping the valid ones', () => {
    const path = join(dir, 'v2-bad-assignment.json');
    writeFileSync(
      path,
      JSON.stringify({
        version: 2,
        // 'fp-bad' → a number, 'fp-empty' → '' (both invalid); 'fp-A' is the only keeper.
        assignmentsByFingerprint: { 'fp-A': 'main', 'fp-bad': 42, 'fp-empty': '' },
        cameras: {},
      }),
      'utf8',
    );
    expect(loadLayout(path)?.assignmentsByFingerprint).toEqual({ 'fp-A': 'main' });
  });

  it('drops invalid cameras (an array map, or non-finite fields) instead of casting them through', () => {
    const arrPath = join(dir, 'v2-array-cameras.json');
    writeFileSync(arrPath, JSON.stringify({ version: 2, assignmentsByFingerprint: { 'fp-A': 'main' }, cameras: ['nope'] }), 'utf8');
    expect(loadLayout(arrPath)?.cameras).toEqual({});

    const badPath = join(dir, 'v2-bad-camera.json');
    writeFileSync(
      badPath,
      JSON.stringify({
        version: 2,
        assignmentsByFingerprint: { 'fp-A': 'main' },
        cameras: { good: { panX: 5, panY: 6, zoom: 1.5 }, bad: { panX: 'x', panY: 0, zoom: 1 } },
      }),
      'utf8',
    );
    expect(loadLayout(badPath)?.cameras).toEqual({ good: { panX: 5, panY: 6, zoom: 1.5 } });
  });

  it('drops a zero-size node (no invisible 0×0 zombie)', () => {
    const path = join(dir, 'v2-zero-size.json');
    writeFileSync(
      path,
      JSON.stringify({
        version: 2,
        assignmentsByFingerprint: { 'fp-A': 'main' },
        cameras: {},
        nodes: [{ kind: 'terminal', id: 'z', canvasId: 'main', x: 0, y: 0, width: 0, height: 0, ptyId: 'z' }],
      }),
      'utf8',
    );
    expect(loadLayout(path)?.nodes).toEqual([]);
  });
});
