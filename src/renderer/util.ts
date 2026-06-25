/** Shared renderer-side helpers (DOM/React-free, pure). */

/** Extract a readable message from an unknown rejection — an `Error.message`, a
 *  raw string, or a generic fallback. Used by the panes that surface an `fs`
 *  reject IN the pane (FilesPane, EditorPane) rather than crashing it. */
export const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : typeof err === 'string' ? err : 'failed to read';
