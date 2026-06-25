import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FilesManager } from '../../src/main/files-manager';

/** A throwaway base with a confined `root` and a sibling `outside` dir, per test. */
let base: string;
let root: string;
let outside: string;
let realRoot: string;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(tmpdir(), 'mosaic-files-'));
  root = path.join(base, 'root');
  outside = path.join(base, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(root, 'hello.txt'), 'hello world', 'utf8');
  fs.mkdirSync(path.join(root, 'sub'));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP SECRET', 'utf8');
  realRoot = fs.realpathSync(root);
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('FilesManager.readDir', () => {
  it('lists the entries of the root when given an empty path (cwd="" ⇒ root)', () => {
    const manager = new FilesManager(root);
    const result = manager.readDir('');

    expect(result.path).toBe(realRoot);
    const byName = Object.fromEntries(result.entries.map((e) => [e.name, e]));
    expect(byName['hello.txt']?.isDirectory).toBe(false);
    expect(byName['sub']?.isDirectory).toBe(true);
    expect(byName['sub']?.path).toBe(path.join(realRoot, 'sub'));
  });

  it('lists a confined subdirectory', () => {
    const manager = new FilesManager(root);
    const result = manager.readDir(path.join(root, 'sub'));
    expect(result.entries).toEqual([]); // freshly created, empty
  });

  it('THROWS listing a real directory OUTSIDE the root (escape)', () => {
    const manager = new FilesManager(root);
    expect(() => manager.readDir(outside)).toThrow(/escapes the allowed root/);
    expect(() => manager.readDir(path.join(root, '..', 'outside'))).toThrow(/escapes the allowed root/);
  });
});

describe('FilesManager.readFile', () => {
  it('returns a file’s UTF-8 content and its resolved path', () => {
    const manager = new FilesManager(root);
    const result = manager.readFile(path.join(root, 'hello.txt'));
    expect(result.content).toBe('hello world');
    expect(result.path).toBe(path.join(realRoot, 'hello.txt'));
  });

  it('THROWS reading a real file OUTSIDE the root (escape)', () => {
    const manager = new FilesManager(root);
    expect(() => manager.readFile(path.join(outside, 'secret.txt'))).toThrow(/escapes the allowed root/);
  });

  it('THROWS reading a file through a junction whose target is outside the root', () => {
    // Lexically `<root>/escape-link/secret.txt` is "inside"; realpathSync catches it.
    const link = path.join(root, 'escape-link');
    try {
      fs.symlinkSync(outside, link, 'junction');
    } catch {
      return; // this environment can't create a link — skip rather than falsely pass
    }
    const manager = new FilesManager(root);
    expect(() => manager.readFile(path.join(link, 'secret.txt'))).toThrow(/escapes the allowed root/);
  });

  it('propagates an error for a missing file (never swallowed)', () => {
    const manager = new FilesManager(root);
    expect(() => manager.readFile(path.join(root, 'nope.txt'))).toThrow();
  });

  it('rejects a file larger than the cap with a clear error', () => {
    const big = path.join(root, 'big.bin');
    fs.writeFileSync(big, Buffer.alloc(2 * 1024 * 1024 + 1)); // 2 MB + 1 byte
    const manager = new FilesManager(root);
    expect(() => manager.readFile(big)).toThrow(/too large/);
  });
});

describe('FilesManager.writeFile', () => {
  it('writes UTF-8 content to a confined file and returns its resolved path; the read-back matches', () => {
    const manager = new FilesManager(root);
    const target = path.join(root, 'hello.txt');
    const result = manager.writeFile(target, 'rewritten body');
    expect(result.path).toBe(path.join(realRoot, 'hello.txt'));
    expect(fs.readFileSync(target, 'utf8')).toBe('rewritten body');
    expect(manager.readFile(target).content).toBe('rewritten body'); // round-trips through the manager
  });

  it('writes an empty string (saving an emptied buffer)', () => {
    const manager = new FilesManager(root);
    const target = path.join(root, 'hello.txt');
    manager.writeFile(target, '');
    expect(fs.readFileSync(target, 'utf8')).toBe('');
  });

  it('THROWS writing a file OUTSIDE the root (escape) — the secret is untouched', () => {
    const manager = new FilesManager(root);
    const secret = path.join(outside, 'secret.txt');
    expect(() => manager.writeFile(secret, 'pwned')).toThrow(/escapes the allowed root/);
    expect(() => manager.writeFile(path.join(root, '..', 'outside', 'secret.txt'), 'pwned')).toThrow(
      /escapes the allowed root/,
    );
    expect(fs.readFileSync(secret, 'utf8')).toBe('TOP SECRET'); // never overwritten
  });

  it('THROWS writing through a junction whose target is outside the root', () => {
    const link = path.join(root, 'escape-link');
    try {
      fs.symlinkSync(outside, link, 'junction');
    } catch {
      return; // this environment can't create a link — skip rather than falsely pass
    }
    const manager = new FilesManager(root);
    expect(() => manager.writeFile(path.join(link, 'secret.txt'), 'pwned')).toThrow(/escapes the allowed root/);
    expect(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8')).toBe('TOP SECRET');
  });

  it('THROWS writing a not-yet-existing path (no "Save As" in v1 — realpath rejects it)', () => {
    const manager = new FilesManager(root);
    expect(() => manager.writeFile(path.join(root, 'brand-new.txt'), 'x')).toThrow(/not found or unreadable/);
  });

  it('rejects writing content larger than the cap (a runaway buffer is not flushed)', () => {
    const manager = new FilesManager(root);
    const target = path.join(root, 'hello.txt');
    const huge = 'x'.repeat(2 * 1024 * 1024 + 1); // 2 MB + 1 byte of UTF-8
    expect(() => manager.writeFile(target, huge)).toThrow(/refusing to write/);
    expect(fs.readFileSync(target, 'utf8')).toBe('hello world'); // original intact
  });
});
