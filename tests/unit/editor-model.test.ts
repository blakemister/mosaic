import { describe, it, expect } from 'vitest';
import { languageForPath, staleModelIds, type LanguageInfo } from '../../src/renderer/editor/editor-model';

/**
 * The editor node's two load-bearing pure helpers (T5.10): language inference
 * from a path, and the reaper's "which models are now stale" decision — the
 * latter is the proof that a model SURVIVES a pane unmount (node still present)
 * but is disposed when the NODE is removed (node absent).
 */

// A fixture mirroring the shape of Monaco's `getLanguages()` entries.
const LANGS: LanguageInfo[] = [
  { id: 'typescript', extensions: ['.ts', '.tsx'] },
  { id: 'json', extensions: ['.json'] },
  { id: 'css', extensions: ['.css'] },
  { id: 'markdown', extensions: ['.md', '.markdown'] },
  { id: 'dockerfile', extensions: ['.dockerfile'], filenames: ['Dockerfile'] },
];

describe('languageForPath', () => {
  it('infers a language from the file extension, case-insensitively', () => {
    expect(languageForPath('C:\\repo\\src\\App.TSX', LANGS)).toBe('typescript');
    expect(languageForPath('/home/u/data.json', LANGS)).toBe('json');
    expect(languageForPath('notes.MD', LANGS)).toBe('markdown');
  });

  it('matches an exact filename (a dotless name like Dockerfile) over the extension', () => {
    // `Dockerfile` has no `.ext` but registers via `filenames` — it must still resolve.
    expect(languageForPath('/srv/app/Dockerfile', LANGS)).toBe('dockerfile');
  });

  it('falls back to plaintext for an unknown or extension-less path', () => {
    expect(languageForPath('/var/log/output.weirdext', LANGS)).toBe('plaintext');
    expect(languageForPath('LICENSE', LANGS)).toBe('plaintext');
  });

  it('uses the last path segment, not a directory name that looks like a file', () => {
    // A `.ts` directory in the path must NOT win over the real (extension-less) file.
    expect(languageForPath('/a/weird.ts/realfile', LANGS)).toBe('plaintext');
  });
});

describe('staleModelIds (the reaper decision: model dies with the NODE, not the mount)', () => {
  it('keeps a model whose node is still present (a mere pane unmount must NOT reap it)', () => {
    // Node 'a' is still in the scene though its pane unmounted (reassignment / off-screen):
    // its model must survive, so it is NOT reported stale.
    const present = new Set(['a', 'b']);
    expect(staleModelIds(['a'], present)).toEqual([]);
  });

  it('reports a model stale once its node is gone from the scene (removeNode)', () => {
    const present = new Set(['b']); // 'a' was removed
    expect(staleModelIds(['a', 'b'], present)).toEqual(['a']);
  });

  it('reaps every orphaned model and leaves present ones, in held order', () => {
    const present = new Set(['keep1', 'keep2']);
    expect(staleModelIds(['gone1', 'keep1', 'gone2', 'keep2'], present)).toEqual(['gone1', 'gone2']);
  });

  it('is a no-op when no models are held', () => {
    expect(staleModelIds([], new Set(['a']))).toEqual([]);
  });
});
