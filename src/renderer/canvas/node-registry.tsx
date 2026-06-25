import { memo, type ComponentType, type CSSProperties } from 'react';
import type { NodeId, NodeKind } from '@shared/canvas';
import { TerminalPane } from '../terminal/TerminalPane';
import { BrowserPane } from '../browser/BrowserPane';
import { FilesPane } from '../files/FilesPane';

/**
 * A node's body component — fills its node box (below the header) and is keyed by
 * a single stable id, so it never reconciles on per-frame camera re-renders (it is
 * `memo`'d on that id). The body the canvas mounts is chosen by {@link NODE_BODIES}.
 */
export type NodeBody = ComponentType<{ id: NodeId }>;

const placeholderStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'grid',
  placeItems: 'center',
  color: 'rgba(235, 240, 255, 0.45)',
  font: '500 13px Inter, system-ui, sans-serif',
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
  userSelect: 'none',
};

/** A labelled stand-in for a kind whose real body lands in a later task. */
const makePlaceholder = (label: string): NodeBody =>
  memo(function NodePlaceholder() {
    return <div style={placeholderStyle}>{label}</div>;
  });

/**
 * `kind → body`. **Exhaustive over {@link NodeKind}** — a `Record<NodeKind, …>`, so
 * adding a kind without a body here is a compile error. `terminal` is the real pane
 * (already `memo`'d on its id); `browser` is the real transparent body over the
 * native `WebContentsView` overlay (T5.7); `files` is the real DOM file browser
 * (T5.9); `editor` is a placeholder until T5.10 replaces it.
 */
export const NODE_BODIES: Record<NodeKind, NodeBody> = {
  terminal: TerminalPane,
  browser: BrowserPane,
  files: FilesPane,
  editor: makePlaceholder('Editor'),
};
