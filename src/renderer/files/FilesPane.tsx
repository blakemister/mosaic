import { type CSSProperties, memo, useEffect, useMemo, useState } from 'react';
import { DEFAULT_NODE_H, DEFAULT_NODE_W, type NodeId } from '@shared/canvas';
import type { DirEntry } from '@shared/types';
import { dispatchCanvas, useNodeOfKind } from '../store';
import { color, font, paneBodyStyle, paneStripStyle } from '../styles/theme';
import { messageOf } from '../util';

/**
 * The renderer body for a `files` node — a DOM file tree/list (NOT a native
 * overlay, so it rides the canvas CSS transform like any node and needs no
 * setBounds/zoom plumbing). The node's `cwd` seeds the initial listing; `''` means
 * "the allowed root" (the home dir), which main maps for us, so a fresh files node
 * never has to know the absolute root path.
 *
 * Navigation is renderer-local React state: clicking a directory re-reads into it,
 * a `..` row walks back up, and clicking a FILE opens it in a sibling `editor` node
 * (a real Monaco editor as of T5.10, which reads the path via files.readFile). Every
 * directory read / file open goes through `window.mosaic.files.*` (INVOKE), so an
 * `fs` error rejects the promise and is shown IN the pane, never crashing it.
 *
 * Gesture discipline (mirrors BrowserPane): no `pointerEvents`/`stopPropagation`
 * tricks — presses bubble to the node wrapper so the canvas shift-pan / ctrl-zoom /
 * raise still work; only the internal list scrolls.
 */
const FilesPaneView = ({ id }: { id: NodeId }) => {
  // Look up THIS node from the mirrored scene, narrowed to the files variant (the
  // pane only gets `id`). `canvasId` + the node's world rect are read at open time
  // to place the editor node a file-open spawns.
  const node = useNodeOfKind(id, 'files');
  const seedCwd = node?.cwd ?? '';

  // The directory currently shown — a navigation cursor local to the pane (never in
  // Scene). `null` means "not navigated yet ⇒ use the node's seed cwd", so a node
  // whose seed re-seeds (a persisted restore) is followed WITHOUT a setState-in-effect
  // sync: the effective cwd is derived, and any user navigation overrides it.
  const [navCwd, setNavCwd] = useState<string | null>(null);
  const cwd = navCwd ?? seedCwd;

  // One read result bundle, so the resolve/reject path sets it in a SINGLE setState
  // (no synchronous setState in the effect body — the linter's set-state-in-effect
  // rule). `error` is null on success; `resolvedPath` is main's absolute path for cwd.
  const [result, setResult] = useState<{ resolvedPath: string | null; entries: DirEntry[]; error: string | null }>({
    resolvedPath: null,
    entries: [],
    error: null,
  });
  const { resolvedPath, entries, error } = result;

  // Read `cwd` whenever it changes. An async reject (a confinement violation, a
  // vanished dir) is caught and shown in the pane — the pane never crashes. A
  // `cancelled` flag drops a stale resolve if the user navigates again mid-read. The
  // only setState calls are INSIDE the async callbacks, never synchronous in the body.
  useEffect(() => {
    let cancelled = false;
    window.mosaic.files
      .readDir({ id, path: cwd })
      .then((res) => {
        if (!cancelled) setResult({ resolvedPath: res.path, entries: sortEntries(res.entries), error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) setResult({ resolvedPath: null, entries: [], error: messageOf(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [id, cwd]);

  // The parent of the resolved path, or null at/above the root (the read would just
  // reject, but hiding the `..` row is the cleaner affordance). Uses a separator-
  // agnostic slice so it works for both Windows and POSIX paths.
  const parentPath = useMemo(() => parentOf(resolvedPath), [resolvedPath]);
  const atRoot = parentPath === null || (node && parentWouldEscape(resolvedPath, seedCwd));

  const openEntry = (entry: DirEntry): void => {
    if (entry.isDirectory) {
      setNavCwd(entry.path);
      return;
    }
    openFileInEditor(entry.path);
  };

  // Open a file in a NEW editor node near this files node — a real Monaco editor
  // (T5.10) that reads the path through files.readFile and edits it in memory.
  // Placed with a small cascade offset so it doesn't sit exactly under this node.
  const openFileInEditor = (filePath: string): void => {
    if (!node) return;
    dispatchCanvas({
      type: 'addNode',
      node: {
        kind: 'editor',
        id: crypto.randomUUID(),
        canvasId: node.canvasId,
        x: node.x + 48,
        y: node.y + 48,
        width: DEFAULT_NODE_W,
        height: DEFAULT_NODE_H,
        path: filePath,
      },
    });
  };

  return (
    <div style={bodyStyle}>
      <div style={stripStyle} title={resolvedPath ?? undefined}>
        {error ? 'Error' : resolvedPath ? displayPath(resolvedPath) : 'Loading…'}
      </div>
      <div style={listStyle}>
        {error ? (
          <div style={errorStyle}>{error}</div>
        ) : (
          <>
            {!atRoot && parentPath && (
              <button type="button" style={rowStyle} onClick={() => setNavCwd(parentPath)}>
                <span style={glyphStyle}>↰</span>
                <span style={nameStyle}>..</span>
              </button>
            )}
            {entries.map((entry) => (
              <button key={entry.path} type="button" style={rowStyle} onClick={() => openEntry(entry)}>
                <span style={glyphStyle}>{entry.isDirectory ? '▸' : '·'}</span>
                <span style={nameStyle}>{entry.name}</span>
              </button>
            ))}
            {entries.length === 0 && <div style={emptyStyle}>empty directory</div>}
          </>
        )}
      </div>
    </div>
  );
};

/** Directories first, then files; each group alphabetical (case-insensitive). */
const sortEntries = (entries: DirEntry[]): DirEntry[] =>
  [...entries].sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

/** The last path segment (folder/file name) for the header, sep-agnostic. */
const displayPath = (p: string): string => {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : p;
};

/** The parent directory of an absolute path, or null if it has no parent segment. */
const parentOf = (p: string | null): string | null => {
  if (!p) return null;
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  if (idx <= 0) return null; // root or no separator — no walkable parent
  return p.slice(0, idx);
};

/**
 * True when walking to the parent would step ABOVE the node's confinement root.
 * The node seeds at `cwd` (`''` ⇒ the home root): once the resolved path equals the
 * seed's resolved root we hide `..` rather than issue a read main will reject. For
 * the `''`-rooted default we can't know the root path renderer-side, so we never
 * hide `..` (the reject is caught and shown). For a non-empty seed we compare.
 */
const parentWouldEscape = (resolved: string | null, seedCwd: string): boolean =>
  seedCwd !== '' && resolved !== null && resolved === seedCwd;

// Files body + strip are the shared pane chrome verbatim (D3) — no per-pane drift.
const bodyStyle = paneBodyStyle;
const stripStyle = paneStripStyle;

const listStyle: CSSProperties = {
  flex: '1 1 auto',
  overflow: 'auto',
  padding: '4px 0',
};

const rowStyle: CSSProperties = {
  appearance: 'none',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  background: 'transparent',
  border: 'none',
  padding: '4px 12px',
  cursor: 'pointer',
  textAlign: 'left',
  color: color.text,
  font: `12px ${font.sans}`,
};

const glyphStyle: CSSProperties = {
  flex: '0 0 auto',
  width: 12,
  textAlign: 'center',
  color: color.textDim,
  fontFamily: font.mono,
  fontSize: 11,
};

const nameStyle: CSSProperties = {
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

const emptyStyle: CSSProperties = {
  padding: '8px 12px',
  color: color.textDim,
  font: `11px ${font.sans}`,
  fontStyle: 'italic',
};

const errorStyle: CSSProperties = {
  padding: '10px 12px',
  color: '#f87171',
  font: `12px ${font.sans}`,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
};

/**
 * Memoized on `id` (its only, stable prop): CanvasView re-renders on every camera/
 * drag broadcast, but a files body must not reconcile per frame. Its store
 * subscription is a narrow selector, so it only re-renders when ITS node changes.
 */
export const FilesPane = memo(FilesPaneView);
