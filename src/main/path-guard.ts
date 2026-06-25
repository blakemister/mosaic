/**
 * Main-only path confinement for the files node. Lives in `main/` (not the
 * renderer-safe `shared/ipc-guards.ts`) because it needs `node:path`/`node:fs`,
 * which a sandboxed renderer can't import — the same reason `shared/` stays
 * `node:*`-free.
 *
 * The files manager reads arbitrary renderer-supplied paths off the disk, so EVERY
 * path is funnelled through {@link assertConfinedPath} BEFORE any read: a path that
 * escapes the allowed root — by a `..` traversal, another drive, an embedded null
 * byte, an NTFS alternate-data-stream/device colon, OR a symlink/junction whose
 * TARGET is outside the root — is rejected with a thrown Error (which rejects the
 * renderer's `invoke`, surfaced in the pane, never swallowed).
 */
import { realpathSync } from 'node:fs';
import path from 'node:path';

/**
 * Assert `requested` resolves to a real path INSIDE `root` (or is `root` itself),
 * and return the canonical (symlink-resolved) absolute path the caller should read.
 *
 * Confinement is done on the REAL path (`fs.realpathSync`), NOT a lexical
 * `path.resolve`: `path.resolve` only normalises `..`, it does NOT follow symlinks,
 * so a junction planted inside the root (a non-admin Windows user can `mklink /J`
 * in their own home) pointing at `C:\Windows\System32\…` would lexically still look
 * "inside" the root and leak any file. `realpathSync` canonicalises through the link
 * and the check then fails. `realpathSync` throws `ENOENT` for a path that does not
 * exist, which correctly rejects it (you can't read it anyway).
 *
 * @throws {Error} on a null byte, a Windows ADS/device colon, a non-existent path,
 *   or a real path that escapes the root.
 */
export const assertConfinedPath = (requested: string, root: string): string => {
  if (requested.includes('\0') || root.includes('\0')) {
    throw new Error('path rejected: contains a null byte');
  }
  // On Windows a colon past the drive letter (index ≥ 2) addresses an alternate
  // data stream (`file.txt:Zone.Identifier`) or a device — neither shows up in a
  // directory listing, so reject them rather than serve hidden stream content.
  if (process.platform === 'win32' && requested.indexOf(':', 2) !== -1) {
    throw new Error('path rejected: alternate data stream or device path');
  }

  let resolvedRoot: string;
  let resolved: string;
  try {
    resolvedRoot = realpathSync(root);
    resolved = realpathSync(requested);
  } catch {
    // ENOENT / EACCES — the path doesn't exist or can't be canonicalised. Reject
    // without echoing the renderer-supplied string (don't leak filesystem layout).
    throw new Error('path rejected: not found or unreadable');
  }

  // Equal to the root is allowed (listing the root itself). Otherwise the resolved
  // path must sit BELOW the root, i.e. start with `root + sep` (NOT bare
  // `startsWith(root)`, so a sibling like `<root>-evil` can't masquerade as confined).
  if (resolved === resolvedRoot) return resolved;
  if (resolved.startsWith(resolvedRoot + path.sep)) return resolved;

  throw new Error('path rejected: escapes the allowed root');
};
