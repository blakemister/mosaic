import { type ComponentType } from 'react';
import type { NodeId, NodeKind } from '@shared/canvas';
import { TerminalPane } from '../terminal/TerminalPane';
import { BrowserPane } from '../browser/BrowserPane';
import { FilesPane } from '../files/FilesPane';
import { EditorPane } from '../editor/EditorPane';

/**
 * A node's body component — fills its node box (below the header) and is keyed by
 * a single stable id, so it never reconciles on per-frame camera re-renders (it is
 * `memo`'d on that id). The body the canvas mounts is chosen by {@link NODE_BODIES}.
 */
export type NodeBody = ComponentType<{ id: NodeId }>;

/**
 * `kind → body`. **Exhaustive over {@link NodeKind}** — a `Record<NodeKind, …>`, so
 * adding a kind without a body here is a compile error. `terminal` is the real pane
 * (already `memo`'d on its id); `browser` is the real transparent body over the
 * native `WebContentsView` overlay (T5.7); `files` is the real DOM file browser
 * (T5.9); `editor` is the real Monaco editor (T5.10). Every kind now has a real body.
 */
export const NODE_BODIES: Record<NodeKind, NodeBody> = {
  terminal: TerminalPane,
  browser: BrowserPane,
  files: FilesPane,
  editor: EditorPane,
};
