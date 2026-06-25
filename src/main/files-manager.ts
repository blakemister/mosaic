/**
 * The main-side handler for a `files` node. STATELESS by design (v1): it holds the
 * allowed root and serves read-on-demand directory listings / file reads — no
 * `FSWatcher`, no long-lived per-node state, so there is nothing to reap at quit
 * (mirrors the PtyManager/WebContentsViewManager shape, minus the lifecycle).
 *
 * EVERY renderer-supplied path is confined to the root via {@link assertConfinedPath}
 * BEFORE any `fs` call, so a `..` traversal or an absolute path to another drive is
 * rejected before it can touch the disk. `fs` errors are NEVER swallowed — they
 * propagate out of `readDir`/`readFile` and reject the renderer's `invoke` (the IPC
 * layer `handle`s these, so the rejection is surfaced in the pane, not lost).
 *
 * `node:fs`/`node:path` work under vitest (unlike `electron`), so the root is the
 * only injected dependency — the confinement + read behaviour is unit-tested
 * against a real temp dir. The real construction passes `app.getPath('home')`.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { DirEntry, FilesReadDirResult, FilesReadFileResult } from '@shared/types';
import { assertConfinedPath } from './path-guard';

/** Reject reading a file larger than this so a huge binary can't hang the IPC. */
const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

export class FilesManager {
  readonly #root: string;

  constructor(root: string) {
    // realpathSync (not path.resolve) so the root is canonical THROUGH any symlink —
    // it must match what assertConfinedPath compares against (which also realpaths),
    // and `readDir('')` returns this exact root.
    this.#root = fs.realpathSync(root);
  }

  /** The allowed root — exposed read-only (the renderer never sets it). */
  get root(): string {
    return this.#root;
  }

  /**
   * List a directory. An empty/falsy `requested` path means "the root itself", so a
   * fresh files node (whose `cwd` is `''`) lists the home dir without the renderer
   * ever needing to know the absolute root path. Confines the path, then reads it;
   * an `fs` error (missing dir, not a directory, permission) propagates to reject.
   */
  readDir(requested: string): FilesReadDirResult {
    const target = requested ? assertConfinedPath(requested, this.#root) : this.#root;

    const dirents = fs.readdirSync(target, { withFileTypes: true });
    const entries: DirEntry[] = dirents.map((d) => ({
      name: d.name,
      path: path.join(target, d.name),
      isDirectory: d.isDirectory(),
    }));
    return { path: target, entries };
  }

  /**
   * Read a file's UTF-8 text. Confines the path, caps the size (a >2 MB file rejects
   * with a clear error rather than streaming a huge binary through the IPC), then
   * reads it; an `fs` error propagates to reject the invoke.
   */
  readFile(requested: string): FilesReadFileResult {
    const target = assertConfinedPath(requested, this.#root);

    const { size } = fs.statSync(target);
    if (size > MAX_FILE_BYTES) {
      throw new Error(`file too large to open (${size} bytes, max ${MAX_FILE_BYTES})`);
    }
    const content = fs.readFileSync(target, 'utf8');
    return { path: target, content };
  }
}
