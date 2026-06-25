import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { assertConfinedPath } from '../../src/main/path-guard';

// Confinement is checked on the REAL (symlink-resolved) path, so the tests use
// actually-created dirs/files — a junction planted inside the root pointing outside
// is the attack that a lexical path.resolve missed.
let base: string;
let root: string;
let outside: string;
let realRoot: string;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(tmpdir(), 'mosaic-guard-'));
  root = path.join(base, 'root');
  outside = path.join(base, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.mkdirSync(path.join(root, 'sub'));
  fs.writeFileSync(path.join(root, 'file.txt'), 'x');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP SECRET');
  realRoot = fs.realpathSync(root);
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('assertConfinedPath', () => {
  it('accepts the root itself and existing paths inside it (returns the real path)', () => {
    expect(assertConfinedPath(root, root)).toBe(realRoot);
    expect(assertConfinedPath(path.join(root, 'sub'), root)).toBe(path.join(realRoot, 'sub'));
    expect(assertConfinedPath(path.join(root, 'file.txt'), root)).toBe(path.join(realRoot, 'file.txt'));
  });

  it('THROWS on an existing path OUTSIDE the root (a `..` traversal to a real sibling)', () => {
    expect(() => assertConfinedPath(outside, root)).toThrow(/escapes the allowed root/);
    expect(() => assertConfinedPath(path.join(root, '..', 'outside'), root)).toThrow(/escapes the allowed root/);
  });

  it('THROWS on a sibling that merely shares the root prefix (root-evil)', () => {
    const sibling = `${root}-evil`;
    fs.mkdirSync(sibling); // exists, so the check exercises the `root + sep` prefix logic, not ENOENT
    expect(() => assertConfinedPath(sibling, root)).toThrow(/escapes the allowed root/);
  });

  it('THROWS on a SYMLINK/junction inside the root whose TARGET is outside it (the real escape)', () => {
    // The CRITICAL a lexical path.resolve missed: a junction planted in the root
    // (a non-admin Windows user can mklink /J in their own home) pointing outside
    // would lexically look "inside" and leak any file. realpathSync canonicalises it.
    const link = path.join(root, 'escape-link');
    try {
      fs.symlinkSync(outside, link, 'junction'); // 'junction' on Windows (no admin); a dir symlink elsewhere
    } catch {
      return; // this environment can't create a link — skip rather than falsely pass
    }
    expect(() => assertConfinedPath(path.join(link, 'secret.txt'), root)).toThrow(/escapes the allowed root/);
    expect(() => assertConfinedPath(link, root)).toThrow(/escapes the allowed root/);
  });

  it('THROWS on a non-existent path (cannot be canonicalised ⇒ unreadable)', () => {
    expect(() => assertConfinedPath(path.join(root, 'nope', 'x.txt'), root)).toThrow(/not found or unreadable/);
  });

  it('THROWS on an embedded null byte (poison-byte truncation)', () => {
    expect(() => assertConfinedPath(path.join(root, 'file\0.txt'), root)).toThrow(/null byte/);
  });

  it('THROWS on a Windows alternate-data-stream / device colon path', () => {
    if (process.platform !== 'win32') return; // ADS is an NTFS feature
    expect(() => assertConfinedPath(`${path.join(root, 'file.txt')}:Zone.Identifier`, root)).toThrow(
      /alternate data stream/,
    );
  });
});
