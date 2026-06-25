/**
 * Monaco worker wiring for the electron-vite (Vite/Rollup) renderer build.
 *
 * Monaco offloads language intelligence (tokenizing, validation, IntelliSense)
 * to Web Workers. Out of the box it tries to load them from a CDN / a global
 * `MonacoEnvironment.getWorkerUrl`, which the sandboxed, CSP-restricted renderer
 * cannot do. Instead we hand Monaco real `Worker` constructors that Vite bundles
 * locally via its `?worker` import suffix — each becomes its own chunk emitted
 * into `out/renderer`, so there is no network fetch and no CDN dependency.
 *
 * Strategy chosen: the FULL language set (the editor worker + the four language
 * service workers TS/JS, JSON, CSS, HTML). TS/JS share one `ts.worker`. This is
 * the richer v1 (syntax + diagnostics for common file kinds) and is the worker
 * bundling the build must prove resolves; the editor-only fallback (just
 * `editor.worker`) is documented in EditorPane but not used.
 *
 * This module's import is a SIDE EFFECT (it sets `self.MonacoEnvironment`), so it
 * must be imported for effect BEFORE the first `monaco.editor.create` — the
 * EditorPane imports it at module scope to guarantee that ordering.
 */
import type { Environment } from 'monaco-editor';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';

// Monaco reads `self.MonacoEnvironment.getWorker(moduleId, label)`; `label` is the
// language id of the model that needs a worker. We return the Vite-bundled
// constructor for that label, defaulting to the core editor worker. The global is
// already typed as `Environment | undefined` by monaco's own ambient declaration.
const environment: Environment = {
  getWorker(_workerId: string, label: string): Worker {
    switch (label) {
      case 'typescript':
      case 'javascript':
        return new TsWorker();
      case 'json':
        return new JsonWorker();
      case 'css':
      case 'scss':
      case 'less':
        return new CssWorker();
      case 'html':
      case 'handlebars':
      case 'razor':
        return new HtmlWorker();
      default:
        return new EditorWorker();
    }
  },
};

self.MonacoEnvironment = environment;
