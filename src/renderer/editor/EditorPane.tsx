import { type CSSProperties, memo, useEffect, useRef, useState } from 'react';
// `monaco-editor` resolves to its ESM `editor.main.js`, whose modules import
// their own `.css` (e.g. `import './x.css'`) — Vite bundles that transitively,
// so the editor renders fully styled with NO explicit CSS import here.
import * as monaco from 'monaco-editor';
import type { NodeId } from '@shared/canvas';
import { useCanvasStore, useNodeOfKind } from '../store';
import { color } from '../styles/theme';
import { messageOf } from '../util';
import { languageForPath as inferLanguage, staleModelIds } from './editor-model';
// Side-effect import: wires `self.MonacoEnvironment.getWorker` to the Vite-bundled
// workers. MUST run before the first `monaco.editor.create` below, so it is a
// module-scope import here (evaluated when this module first loads).
import './monaco-setup';

/**
 * The renderer body for an `editor` node — a Monaco code editor over an
 * in-memory text model. Like the other panes it is `memo`'d on its `id`, reads
 * its node from the mirrored store, and uses inline `CSSProperties`. Gesture
 * discipline mirrors FilesPane/BrowserPane: nothing here `stopPropagation`s the
 * wrapper-bound canvas gestures, so raise/drag/pan still work; Monaco owns its
 * own keyboard/mouse inside the editor body.
 *
 * SCOPE: open + edit text in memory; the model survives a React unmount; it
 * reflows on node resize; clicks land on the correct character under the canvas's
 * `scale()`. SAVE-to-disk is wired — Ctrl+S (the `mosaic.save` action) writes the
 * buffer back through the confined `files.write` IPC, and a corner dot shows
 * unsaved state, tracked against Monaco's `alternativeVersionId` so undoing back to
 * the saved content clears it. A path-less scratch buffer has no save target.
 *
 * Model lifecycle (the crux — see {@link MODELS}): the `ITextModel` lives in a
 * MODULE-SCOPE map keyed by node id, OUTSIDE React. A placeholder unmount (e.g.
 * monitor reassignment pans this node off a window) disposes only the editor
 * *instance*, never the model — so the buffer and full undo stack survive and
 * the next mount rebinds to the same model. The model is disposed only when the
 * NODE itself is removed, via one module-scope store subscription ({@link
 * ensureModelReaper}), so a removed node can't leak its model.
 */

// node id → its in-memory text model. Module scope so it OUTLIVES any pane
// mount: a pane unmount (reassignment / panned out of view) disposes the editor
// instance but leaves the model here, preserving the buffer + undo history.
const MODELS = new Map<NodeId, monaco.editor.ITextModel>();

// node ids whose async load is in flight, so a remount mid-load doesn't issue a
// second readFile and clobber the model. Module scope = PER renderer process: it
// dedupes within ONE window, not across windows (two monitors of a shared canvas
// each readFile the node — benign, the read is idempotent and each window holds its
// own model; cross-window read-dedup would need main-side coordination, a follow-up).
const LOADING = new Set<NodeId>();

// node id → the model's `alternativeVersionId` at the last save (or successful
// initial load) — the baseline the dirty dot compares the live buffer against.
// Module scope so it survives a pane unmount alongside MODELS (reaped with the
// model). No entry ⇒ no known-saved baseline yet (still loading, a load FAILED, or
// a path-less scratch buffer), which also gates `save` so a failed-load error
// buffer can never overwrite the file it couldn't read.
const SAVED_VERSION = new Map<NodeId, number>();

/** Infer a Monaco language id for a path from Monaco's OWN registered languages,
 *  so it tracks whatever the bundle ships. Delegates to the pure, tested
 *  {@link inferLanguage}; here we just supply Monaco's live language list. */
const languageForPath = (path: string): string => inferLanguage(path, monaco.languages.getLanguages());

/** Get the existing model for `id`, or create one with the given seed + language. */
const getOrCreateModel = (id: NodeId, content: string, language: string): monaco.editor.ITextModel => {
  const existing = MODELS.get(id);
  if (existing) return existing;
  const model = monaco.editor.createModel(content, language);
  MODELS.set(id, model);
  return model;
};

// ── model reaper (wired ONCE) ────────────────────────────────────────────────
// A single module-scope subscription to the renderer store that disposes (and
// map-deletes) the model for any editor id no longer present in the scene's
// nodes. Wiring it once — not per pane — means a node removed while NO pane is
// mounted (it was off-screen) is still reaped on the next scene push. Mirrors
// the doctrine "lifecycle ties to the entity": the model dies with the NODE, not
// the mount.
let reaperWired = false;
const ensureModelReaper = (): void => {
  if (reaperWired) return;
  reaperWired = true;
  // The store broadcasts on EVERY scene change — including every pan/zoom frame.
  // The reaper only cares about the node MAP, so gate on its reference: skip unless
  // `scene.canvas.nodes` actually changed (the reducer returns a new map only on
  // add/move/raise/remove), so a camera frame never walks the models. (Zustand's
  // plain `subscribe` has no selector overload without subscribeWithSelector, so we
  // compare the prior nodes ref ourselves — simpler than adding store middleware.)
  let prevNodes = useCanvasStore.getState().scene.canvas.nodes;
  useCanvasStore.subscribe((state) => {
    const nodes = state.scene.canvas.nodes;
    if (nodes === prevNodes) return;
    prevNodes = nodes;
    if (MODELS.size === 0) return;
    const present = new Set(Object.keys(nodes));
    for (const id of staleModelIds(MODELS.keys(), present)) {
      MODELS.get(id)?.dispose();
      MODELS.delete(id);
      LOADING.delete(id);
      SAVED_VERSION.delete(id);
    }
  });
};

const EditorPaneView = ({ id }: { id: NodeId }) => {
  // This node from the mirrored scene, narrowed to the editor variant (the pane
  // only gets `id`). A narrow selector so the pane re-renders only when ITS node
  // changes, not every camera frame. `path` absent ⇒ a scratch buffer.
  const node = useNodeOfKind(id, 'editor');
  const editorPath = node?.path;

  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  // Holds the in-flight load's cancel flag so the effect cleanup can flip it.
  const cancelRef = useRef<(() => void) | null>(null);
  // The buffer has unsaved changes vs the last save/load baseline (SAVED_VERSION).
  const [dirty, setDirty] = useState(false);

  // Wire the one-time model reaper as a side effect of the first editor mount.
  useEffect(() => {
    ensureModelReaper();
  }, []);

  // Create the Monaco editor bound to this id's model; dispose the EDITOR (never
  // the model) on unmount. Keyed on `id` + `editorPath` so retargeting the node's
  // path rebinds; in practice an editor node's path is set at spawn and stable.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // If we already have a model for this id (survived a prior unmount), bind it
    // immediately. Otherwise create the editor on an empty/scratch model now and,
    // if there's a path, fill it asynchronously — so the editor paints instantly
    // and never blocks the mount on a disk read.
    const hadModel = MODELS.has(id);
    const initialLanguage = editorPath ? languageForPath(editorPath) : 'plaintext';
    const model = getOrCreateModel(id, '', initialLanguage);

    const editor = monaco.editor.create(container, {
      model,
      automaticLayout: false, // we drive layout() from a ResizeObserver (below)
      theme: 'vs-dark',
      fontSize: 13,
      fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, monospace',
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      tabSize: 2,
    });
    editorRef.current = editor;
    // Read-only E2E seam (mirrors TerminalPane's `__terminals`): expose the live
    // editor by id so the in-app hit-testing test can ask Monaco where a column
    // renders, and the save test can fire the `mosaic.save` action. Removed on
    // unmount; never read by app code.
    (window.__editors ??= {})[id] = editor;

    // Dirty = the buffer diverged from the last-saved baseline. Monaco's
    // alternativeVersionId returns to the saved value when you undo back, so this
    // clears itself then too. No baseline (still loading / load failed / scratch) ⇒
    // not dirty. Declared before `save` (which calls it) and re-run once below so a
    // remount onto a surviving model shows the correct state immediately.
    const refreshDirty = (): void => {
      const live = MODELS.get(id);
      const saved = SAVED_VERSION.get(id);
      setDirty(live !== undefined && saved !== undefined && live.getAlternativeVersionId() !== saved);
    };

    // SAVE (Ctrl+S): write the buffer back through the confined files.write IPC,
    // then re-baseline. Gated on a path AND an existing SAVED_VERSION baseline, so a
    // scratch buffer (no target) and a failed-load error buffer (no clean baseline)
    // can never write — the latter guards against truncating a file we couldn't read.
    const save = (): void => {
      if (!editorPath || !SAVED_VERSION.has(id)) return;
      const live = MODELS.get(id);
      if (!live) return;
      window.mosaic.files
        .write({ id, path: editorPath, content: live.getValue() })
        .then(() => {
          SAVED_VERSION.set(id, live.getAlternativeVersionId());
          refreshDirty();
        })
        .catch((err: unknown) => {
          // Never swallow: a write failure (permission, gone, oversize) is surfaced.
          console.error(`Mosaic: save failed for ${editorPath} — ${messageOf(err)}`);
        });
    };
    // An action (not a bare command) so it is keybound, in the command palette, AND
    // triggerable by id from the in-app save test (`editor.trigger(…, 'mosaic.save')`).
    editor.addAction({
      id: 'mosaic.save',
      label: 'Save File',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: save,
    });
    const changeSub = model.onDidChangeContent(refreshDirty);
    refreshDirty();

    // Load the file's content once, on the FIRST mount that creates the model
    // (not on a remount that reused a surviving model, and not if another window
    // is already loading it). An fs reject surfaces as a comment in the buffer
    // rather than crashing the pane — and is never swallowed silently.
    if (editorPath && !hadModel && !LOADING.has(id)) {
      LOADING.add(id);
      let cancelled = false;
      window.mosaic.files
        .readFile({ id, path: editorPath })
        .then((res) => {
          if (cancelled) return;
          const live = MODELS.get(id);
          if (live) {
            live.setValue(res.content);
            monaco.editor.setModelLanguage(live, languageForPath(res.path));
            // The freshly-loaded content IS the saved baseline, so a save right after
            // open is a no-op edit-wise and the dirty dot starts clear. This also
            // ENABLES save (the guard requires a baseline).
            SAVED_VERSION.set(id, live.getAlternativeVersionId());
            refreshDirty();
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          const live = MODELS.get(id);
          if (live) live.setValue(`// failed to open ${editorPath}\n// ${messageOf(err)}\n`);
        })
        .finally(() => {
          LOADING.delete(id);
        });
      // The cancel flag belongs to this mount; record it so the cleanup can flip it.
      cancelRef.current = () => {
        cancelled = true;
      };
    }

    // Reflow: a ResizeObserver on the container drives editor.layout() so Monaco
    // fills the node body and re-wraps when the body box changes. Pass the
    // measured box explicitly — under an ancestor `transform: scale()` (the
    // canvas zoom) Monaco's own DOM measurement can read a SCALED rect and place
    // the caret on the wrong character; handing it the unscaled CSS-px size of
    // the container (offsetWidth/Height, which are transform-independent) keeps
    // Monaco's internal coordinate model in true CSS px, so hit-testing stays
    // correct at zoom 0.5 and 2. See the hit-testing note in this file's header.
    const relayout = (): void => {
      const el = containerRef.current;
      if (!el) return;
      editor.layout({ width: el.offsetWidth, height: el.offsetHeight });
    };
    const observer = new ResizeObserver(relayout);
    observer.observe(container);
    relayout(); // initial measure

    return () => {
      observer.disconnect();
      changeSub.dispose(); // the model survives; only this mount's listener is dropped
      cancelRef.current?.();
      cancelRef.current = null;
      // Dispose ONLY the editor instance — the model stays in MODELS so the
      // buffer + undo survive this unmount (reassignment / off-screen pan). The
      // model is disposed solely by the reaper when the NODE is removed.
      editor.dispose();
      editorRef.current = null;
      delete window.__editors?.[id];
    };
  }, [id, editorPath]);

  // Monaco mounts into its OWN inner div (Monaco manages that subtree); the dirty
  // dot is a React-owned sibling so the two never fight over the same children.
  return (
    <div style={bodyStyle}>
      <div ref={containerRef} style={editorMountStyle} />
      {dirty && <span data-editor-dirty title="Unsaved changes — Ctrl+S to save" style={dirtyDotStyle} />}
    </div>
  );
};

const bodyStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  background: color.bg,
  overflow: 'hidden',
};

const editorMountStyle: CSSProperties = { position: 'absolute', inset: 0 };

/** The unsaved-changes dot, top-right of the editor body, above Monaco's canvas. */
const dirtyDotStyle: CSSProperties = {
  position: 'absolute',
  top: 6,
  right: 6,
  width: 8,
  height: 8,
  borderRadius: '50%',
  background: '#e0a13a',
  boxShadow: '0 0 6px rgba(224, 161, 58, 0.8)',
  pointerEvents: 'none',
  zIndex: 2,
};

/**
 * Memoized on `id` (its only, stable prop): CanvasView re-renders on every
 * camera/drag broadcast, but the Monaco subtree must not reconcile per frame —
 * only the outer node div's transform moves.
 */
export const EditorPane = memo(EditorPaneView);
