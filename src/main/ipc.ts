import { BrowserWindow, ipcMain, session, WebContentsView } from 'electron';
import { BrowserChannel, CanvasChannel, FilesChannel, PtyChannel } from '@shared/types';
import type {
  BrowserState,
  FilesReadDirResult,
  FilesReadFileResult,
  FilesWriteResult,
  PtyData,
  PtyExit,
  PtyInput,
  PtyResize,
  PtySpawnRequest,
} from '@shared/types';
import { isCanvasNode } from '@shared/canvas';
import type { CanvasAction, DragState } from '@shared/canvas';
import { isDipRect, isDragState, isFiniteNumber, isHttpUrl, isNonEmptyString } from '@shared/ipc-guards';
import { FilesManager } from './files-manager';
import { PtyManager } from './pty-manager';
import {
  WebContentsViewManager,
  type GuestView,
  type HostWindow,
} from './web-contents-view-manager';
import type { CanvasStore } from './canvas-store';

/**
 * Broadcast a PTY event to every live window. When a node straddles a seam its
 * PTY output must reach both windows of the canvas, so the simplest correct
 * thing is to fan out to all windows; each renderer filters by pty id.
 */
const broadcast = (channel: string, payload: PtyData | PtyExit): void => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
};

/** Wire the renderer↔PtyManager channels. Returns the manager so main can kill all on quit. */
export const registerPtyIpc = (): PtyManager => {
  const manager = new PtyManager({
    onData: (msg) => broadcast(PtyChannel.Data, msg),
    onExit: (msg) => broadcast(PtyChannel.Exit, msg),
  });

  // invoke → the handler's promise is tied to spawn's result, so a synchronous
  // node-pty spawn failure rejects the renderer's invoke (shown in the pane).
  ipcMain.handle(PtyChannel.Spawn, (_event, req: PtySpawnRequest) => manager.spawn(req));
  ipcMain.on(PtyChannel.Input, (_event, msg: PtyInput) => manager.write(msg.id, msg.data));
  ipcMain.on(PtyChannel.Resize, (_event, msg: PtyResize) => manager.resize(msg.id, msg.cols, msg.rows));

  return manager;
};

/**
 * Wire the renderer↔CanvasStore channels: fetch the snapshot, dispatch actions.
 *
 * The browser view's lifecycle is MAIN-DRIVEN, keyed to the node id (doctrine #4),
 * NOT mount-driven: the `WebContentsView` is created when the browser node is added
 * and destroyed when it is removed — never on a placeholder unmount (a monitor
 * reassignment must keep page state). So this handler is the one create/destroy
 * site, sitting on the same `addNode`/`removeNode` actions that mutate the store.
 */
export const registerCanvasIpc = (store: CanvasStore, browser: WebContentsViewManager, pty: PtyManager): void => {
  ipcMain.handle(CanvasChannel.GetState, () => store.scene);
  ipcMain.on(CanvasChannel.Action, (_event, action: CanvasAction) => {
    // The renderer is untrusted, so every action variant is structurally validated
    // here before it reaches the reducer — a malformed payload (a non-finite camera,
    // an empty id) is dropped with a warn (NEVER a throw out of an `ipcMain.on`
    // listener, which is uncaught and crashes main), not dispatched into the store.
    if (!isValidCanvasAction(action)) {
      console.warn(`Mosaic: dropping invalid canvas:action ${JSON.stringify((action as { type?: unknown })?.type)}`);
      return;
    }
    // Read the node BEFORE dispatch (removeNode deletes it), so we know what owned
    // resource the removed node had to tear down (a browser view, a terminal's PTY).
    const removedNode =
      action.type === 'removeNode' ? store.state.nodes[action.id] : undefined;
    // removeCanvas deletes every node ON that canvas — capture them before dispatch
    // so their owned resources (PTYs / browser views) are torn down too.
    const removedCanvasNodes =
      action.type === 'removeCanvas'
        ? Object.values(store.state.nodes).filter((n) => n.canvasId === action.canvasId)
        : [];

    store.dispatch(action);

    // A node removed mid-drag by ANOTHER window would strand scene.drag non-null
    // globally (the dragging window only reaps its own listeners). Main is the
    // single chokepoint: if the removed node was the one being dragged, end the drag.
    if (action.type === 'removeNode' && store.scene.drag?.nodeId === action.id) {
      store.setDrag(null);
    }

    // Main-driven create, AFTER dispatch: the node is added to the store either way,
    // so a `create` throw (a hostile url) can't skip the dispatch and desync the
    // renderer (which already has the node optimistically) — a bad url just leaves
    // the node viewless. `create` is idempotent and runs synchronously here, before
    // any renderer processes the broadcast and pushes its first setBounds.
    if (action.type === 'addNode' && action.node.kind === 'browser') {
      try {
        browser.create({ id: action.node.id, url: action.node.url });
      } catch (err) {
        console.warn(`Mosaic: browser node create failed — ${(err as Error).message}`);
      }
    }

    // Explicit close (removeNode) tears down the node's owned resource — and ONLY
    // here. A monitor reassignment dispatches assignMonitor (not removeNode) and a
    // pane unmount dispatches nothing, so this never fires on reassignment/unmount:
    // closing a node kills its PTY / destroys its WebContentsView; reassigning keeps them.
    if (removedNode?.kind === 'browser') browser.destroy({ id: removedNode.id });
    else if (removedNode?.kind === 'terminal') pty.kill(removedNode.ptyId);
    // Tear down every node that was on a removed canvas (same explicit-close rule).
    for (const n of removedCanvasNodes) {
      if (n.kind === 'browser') browser.destroy({ id: n.id });
      else if (n.kind === 'terminal') pty.kill(n.ptyId);
    }
  });
  // Coerce the toggle payloads with `=== true` so a non-boolean from the untrusted
  // renderer can't reach the store as a truthy/falsy non-bool.
  ipcMain.on(CanvasChannel.SetEntered, (_event, entered: unknown) => store.setEntered(entered === true));
  ipcMain.on(CanvasChannel.SetLocked, (_event, locked: unknown) => store.setLocked(locked === true));
  ipcMain.on(CanvasChannel.SetDrag, (_event, drag: unknown) => {
    if (!isDragState(drag)) {
      console.warn('Mosaic: dropping canvas:set-drag with an invalid payload');
      return;
    }
    store.setDrag(drag as DragState | null);
  });
};

/**
 * Structural guard for an inbound {@link CanvasAction}. The renderer is untrusted,
 * so each variant's own fields are validated before dispatch: an `addNode` runs the
 * full node guard (an unknown kind would crash every window's render), and the rest
 * verify the finite numbers / non-empty ids the reducer assumes. An unknown `type`
 * (or a non-object) is rejected. Pure; the caller drops a false with a `console.warn`.
 */
const isValidCanvasAction = (action: unknown): action is CanvasAction => {
  if (typeof action !== 'object' || action === null) return false;
  const a = action as Record<string, unknown>;
  switch (a.type) {
    case 'addNode':
      return isCanvasNode(a.node);
    case 'setCamera': {
      const c = a.camera as Record<string, unknown> | undefined;
      return (
        isNonEmptyString(a.canvasId) &&
        typeof c === 'object' &&
        c !== null &&
        isFiniteNumber(c.panX) &&
        isFiniteNumber(c.panY) &&
        isFiniteNumber(c.zoom)
      );
    }
    case 'moveNode':
      return isNonEmptyString(a.id) && isFiniteNumber(a.x) && isFiniteNumber(a.y);
    case 'assignMonitor':
      return isNonEmptyString(a.displayId) && isNonEmptyString(a.canvasId);
    case 'raiseNode':
    case 'removeNode':
      return isNonEmptyString(a.id);
    case 'removeCanvas':
      return isNonEmptyString(a.canvasId) && isNonEmptyString(a.reassignTo);
    default:
      return false;
  }
};

/**
 * The STRICT guest config for a browser node's `WebContentsView`. It renders an
 * arbitrary cross-origin site, so it is locked down to the floor: context
 * isolation + sandbox on, all node integration off, web security on, and —
 * CRITICALLY — **no preload**. The guest must NEVER receive the mosaic bridge
 * (that would hand untrusted page code the entire main-process IPC surface);
 * omitting `preload` is the single most important invariant here.
 */
/** A dedicated session partition for ALL guest browser views, isolated from the
 *  trusted host windows' default session — its cookies/storage/permissions can
 *  never touch Mosaic's own. */
const GUEST_PARTITION = 'guest:browser';

const GUEST_WEB_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  partition: GUEST_PARTITION,
} as const;

/**
 * Wire the renderer↔WebContentsViewManager channels. Injects the REAL Electron
 * bits (the `WebContentsView` factory + the window lookup) so the manager itself
 * stays Electron-free and unit-testable. Returns the manager so main can destroy
 * all views on quit. Every payload is validated at this boundary; an invalid one
 * is dropped with a `console.warn` — a handler NEVER throws (a throw out of an
 * `ipcMain.on` listener is uncaught and would crash main).
 */
export const registerBrowserIpc = (
  getWindow: (displayId: string) => HostWindow | undefined,
  broadcastToAll: (channel: string, payload: BrowserState) => void,
): WebContentsViewManager => {
  // Lock the guest session down once (it backs every browser view): deny every
  // permission request (camera/mic/geolocation/notifications/…) and block downloads
  // — v1 browser nodes are view-only, so a hostile site can't write to disk or grab
  // a device. Isolated from the trusted host windows' default session.
  const guestSession = session.fromPartition(GUEST_PARTITION);
  guestSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  guestSession.on('will-download', (event) => event.preventDefault());

  const manager = new WebContentsViewManager({
    // Electron's WebContentsView is structurally a GuestView (loadURL, setBounds,
    // the getters), but its overloaded `on` is wider than our narrow seam, so the
    // real type is bridged through `unknown` here — the one place Electron meets
    // the Electron-free manager.
    createView: () =>
      new WebContentsView({ webPreferences: GUEST_WEB_PREFERENCES }) as unknown as GuestView,
    getWindow,
    broadcast: (state) => broadcastToAll(BrowserChannel.State, state),
  });

  // No `browser:create`/`browser:navigate` handler: the view lifecycle is
  // MAIN-driven (created/navigated on addNode in registerCanvasIpc), so the
  // renderer never creates or navigates a view. Only setBounds is renderer-driven.
  ipcMain.on(BrowserChannel.SetBounds, (_event, req: unknown) => {
    const r = req as { id?: unknown; displayId?: unknown; rect?: unknown; zoom?: unknown };
    if (
      !isNonEmptyString(r?.id) ||
      !isNonEmptyString(r?.displayId) ||
      !isDipRect(r?.rect) ||
      !isFiniteNumber(r?.zoom)
    ) {
      console.warn('Mosaic: dropping browser:set-bounds with an invalid payload');
      return;
    }
    manager.setBounds({ id: r.id, displayId: r.displayId, rect: r.rect, zoom: r.zoom });
  });

  // Nav verbs (renderer's nav chrome) — each acts on an ALREADY-LIVE view by id.
  // back/forward/reload only need a non-empty id; an invalid payload is dropped with
  // a warn (a handler NEVER throws out of ipcMain.on). The manager warns on an
  // unknown id (benign race) and the wc methods no-op with no history entry.
  const onNavById = (channel: string, run: (id: string) => void): void => {
    ipcMain.on(channel, (_event, req: unknown) => {
      const r = req as { id?: unknown };
      if (!isNonEmptyString(r?.id)) {
        console.warn(`Mosaic: dropping ${channel} with an invalid payload`);
        return;
      }
      run(r.id);
    });
  };
  onNavById(BrowserChannel.GoBack, (id) => manager.goBack({ id }));
  onNavById(BrowserChannel.GoForward, (id) => manager.goForward({ id }));
  onNavById(BrowserChannel.Reload, (id) => manager.reload({ id }));

  // Navigate validates BOTH a non-empty id AND an http(s) url here, so the manager's
  // assertHttpUrl can never throw out of this listener (it would crash main). A
  // file:/javascript:/data: address is dropped with a warn, never loaded.
  ipcMain.on(BrowserChannel.Navigate, (_event, req: unknown) => {
    const r = req as { id?: unknown; url?: unknown };
    if (!isNonEmptyString(r?.id) || !isHttpUrl(r?.url)) {
      console.warn('Mosaic: dropping browser:navigate with an invalid payload');
      return;
    }
    manager.navigate({ id: r.id, url: r.url as string });
  });

  // NB: there is no `browser:destroy`/`browser:create` IPC channel — the view's
  // lifecycle is MAIN-driven (created/destroyed on addNode/removeNode in
  // registerCanvasIpc), so the renderer is never given a way to create or destroy a
  // view out from under a live node (which would break it silently while the
  // placeholder stays mounted). The nav verbs above only steer an existing view.

  return manager;
};

/**
 * Wire the renderer↔FilesManager channels (rooted at `root`, typically
 * `app.getPath('home')`). Unlike pty/browser these are INVOKE (request/response):
 * the handler's promise IS the read's result, so a validation failure or an `fs`
 * error REJECTS the renderer's invoke — surfaced in the pane, never swallowed.
 * Validation throws (which the invoke turns into a clean rejection) rather than the
 * silent `console.warn` drop used for fire-and-forget `send` channels.
 *
 * Stateless (no FSWatcher, no per-node state), so nothing is returned to reap.
 */
export const registerFilesIpc = (root: string): void => {
  const manager = new FilesManager(root);

  ipcMain.handle(FilesChannel.ReadDir, (_event, req: unknown): FilesReadDirResult => {
    const r = req as { id?: unknown; path?: unknown };
    // An empty `path` is valid (it means the root), so only `id` must be non-empty
    // and `path` must be a string. assertConfinedPath (in the manager) is the real
    // gate — it rejects any traversal BEFORE the fs call.
    if (!isNonEmptyString(r?.id) || typeof r?.path !== 'string') {
      throw new Error('files:read-dir requires a non-empty id and a string path');
    }
    return manager.readDir(r.path);
  });

  ipcMain.handle(FilesChannel.ReadFile, (_event, req: unknown): FilesReadFileResult => {
    const r = req as { id?: unknown; path?: unknown };
    if (!isNonEmptyString(r?.id) || !isNonEmptyString(r?.path)) {
      throw new Error('files:read-file requires a non-empty id and a non-empty path');
    }
    return manager.readFile(r.path);
  });

  ipcMain.handle(FilesChannel.WriteFile, (_event, req: unknown): FilesWriteResult => {
    const r = req as { id?: unknown; path?: unknown; content?: unknown };
    // `content` may legitimately be '' (saving an emptied file), so it's typeof
    // string, NOT non-empty. The path is the real gate (confined in the manager).
    if (!isNonEmptyString(r?.id) || !isNonEmptyString(r?.path) || typeof r?.content !== 'string') {
      throw new Error('files:write requires a non-empty id, a non-empty path, and string content');
    }
    return manager.writeFile(r.path, r.content);
  });
};
