/**
 * Pure, DOM-free helpers for the editor node's model lifecycle — extracted from
 * EditorPane so the load-bearing logic (language inference + the "which models
 * are now stale" computation behind the reaper) is unit-testable under vitest's
 * `node` environment, WITHOUT importing monaco's DOM/worker entry. EditorPane
 * passes monaco's real values in; the tests pass fixtures.
 */
import type { NodeId } from '@shared/canvas';

/** The subset of a Monaco `ILanguageExtensionPoint` the inference reads. */
export type LanguageInfo = { id: string; extensions?: string[]; filenames?: string[] };

/**
 * Map a file path to a language id from a list of registered languages
 * (extension + exact filename), case-insensitively. Returns `'plaintext'` when
 * nothing matches. Exact `filenames` (e.g. `Dockerfile`, `.gitignore`) win over
 * the extension, mirroring Monaco's own precedence. Pure: the caller injects the
 * language list (Monaco's `getLanguages()` in the app, a fixture in tests).
 */
export const languageForPath = (path: string, languages: readonly LanguageInfo[]): string => {
  const name = path.split(/[\\/]/).pop() ?? path;
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  for (const lang of languages) {
    if (lang.filenames?.some((f) => f.toLowerCase() === lower)) return lang.id;
  }
  for (const lang of languages) {
    if (ext && lang.extensions?.some((e) => e.toLowerCase() === ext)) return lang.id;
  }
  return 'plaintext';
};

/**
 * Given the model ids currently held and the set of node ids present in the
 * scene, return the model ids that should be DISPOSED (their node was removed).
 * This is the reaper's decision, isolated from the dispose side effect so it can
 * be asserted directly — the proof that a model survives a mere pane unmount
 * (the node is still present ⇒ NOT stale) but dies with the node (absent ⇒ stale).
 */
export const staleModelIds = (heldIds: Iterable<NodeId>, presentNodeIds: ReadonlySet<NodeId>): NodeId[] => {
  const stale: NodeId[] = [];
  for (const id of heldIds) if (!presentNodeIds.has(id)) stale.push(id);
  return stale;
};
