import { assertHttpUrl, isHttpUrl } from '@shared/ipc-guards';
import type { DipRect } from '@shared/ipc-guards';
import type {
  BrowserCreateRequest,
  BrowserNavigateRequest,
  BrowserSetBoundsRequest,
  BrowserState,
} from '@shared/types';
import type { NodeId } from '@shared/canvas';

/**
 * Owns the live out-of-process `WebContentsView`s for browser nodes, keyed by
 * node id. PtyManager shape verbatim (DECISION §NODE-RENDER INTERFACE):
 * idempotent create that survives a remount, benign-race mutate (warn on an
 * unknown id, never throw or crash), destroy ONLY on an explicit removeNode
 * (never on unmount), and a central `destroyAll` at quit.
 *
 * **Electron-free on purpose (doctrine #8).** The real `WebContentsView` and the
 * `BrowserWindow` lookup are injected as narrow structural types, so the
 * lifecycle/idempotency/security-wiring is unit-testable with plain fakes — no
 * Electron at test time. `ipc.ts` injects the real Electron bits.
 */

/** The subset of Electron's `WebContents` this manager drives. */
export type GuestWebContents = {
  loadURL: (url: string) => void;
  setWindowOpenHandler: (handler: () => { action: 'deny' }) => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  getURL: () => string;
  getTitle: () => string;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  /** Scale the page's content (CSS px → physical px), so the page zooms WITH the
   *  canvas. Electron clamps to [0.25, 5]; we clamp before the call so an
   *  out-of-range camera zoom can't throw. */
  setZoomFactor: (factor: number) => void;
  close: () => void;
};

/** The subset of Electron's `WebContentsView` this manager drives. */
export type GuestView = {
  webContents: GuestWebContents;
  setBounds: (rect: DipRect) => void;
};

/** The subset of Electron's `BrowserWindow` this manager drives (its contentView). */
export type HostWindow = {
  contentView: {
    addChildView: (view: GuestView) => void;
    removeChildView: (view: GuestView) => void;
  };
};

/** The seam injected at construction so the manager stays Electron-free. */
export type WebContentsViewManagerDeps = {
  /** Build a fresh guest view (real impl: `new WebContentsView({ webPreferences })`). */
  createView: () => GuestView;
  /** Resolve a window by displayId (real impl: `windowManager.windows.get`). */
  getWindow: (displayId: string) => HostWindow | undefined;
  /** Push a node's new state to the renderer(s). */
  broadcast: (state: BrowserState) => void;
};

/** A tracked view plus the displayId of the window it is currently attached to. */
type Entry = { view: GuestView; displayId: string | null };

/** Electron's `setZoomFactor` range. A camera zoom outside it (a far zoom-out, or
 *  an extreme zoom-in) is clamped so the call never throws on the hot path. */
const MIN_ZOOM_FACTOR = 0.25;
const MAX_ZOOM_FACTOR = 5;
const clampZoom = (z: number): number =>
  Number.isFinite(z) ? Math.min(MAX_ZOOM_FACTOR, Math.max(MIN_ZOOM_FACTOR, z)) : 1;

export class WebContentsViewManager {
  readonly #views = new Map<NodeId, Entry>();
  readonly #deps: WebContentsViewManagerDeps;

  constructor(deps: WebContentsViewManagerDeps) {
    this.#deps = deps;
  }

  /**
   * Create the view for a browser node, or no-op if one already exists. A browser
   * node's `WebContents` is created once and re-attached by whichever window hosts
   * it, so create is idempotent: it survives a placeholder remount (monitor
   * reassignment) without dropping page state (PtyManager:36).
   *
   * The url is validated to http(s) BEFORE `loadURL` — a throw rejects up to the
   * caller (the IPC layer catches + warns so a hostile payload never crashes main).
   * The guest is locked down at the wire: window.open is denied and any
   * non-http(s) `will-navigate` is cancelled.
   */
  create(req: BrowserCreateRequest): void {
    if (this.#views.has(req.id)) return;

    const url = assertHttpUrl(req.url); // throws on file:/javascript:/data: — before any view exists

    const view = this.#deps.createView();
    const wc = view.webContents;

    // Security: deny every popup/new-window, and cancel any navigation that tries
    // to leave http(s) (file:, javascript:, etc.) — the guest can never be steered
    // to a privileged scheme. BOTH events must be guarded: `will-navigate` covers
    // renderer-initiated navigation, `will-redirect` covers SERVER-side 3xx chains
    // (a 302 Location: file://… would otherwise slip past `will-navigate`).
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    const containNavigation = (...args: unknown[]): void => {
      const details = args[0] as { url?: unknown; preventDefault?: () => void } | undefined;
      const to = details?.url ?? args[1]; // prefer the event object's url; fall back to the deprecated positional arg
      if (!isHttpUrl(to)) details?.preventDefault?.();
    };
    wc.on('will-navigate', containNavigation);
    wc.on('will-redirect', containNavigation);

    // Mirror url/title/nav state to the renderer on every navigation event.
    const emit = (): void => this.#emit(req.id);
    wc.on('did-navigate', emit);
    wc.on('did-navigate-in-page', emit);
    wc.on('page-title-updated', emit);

    this.#views.set(req.id, { view, displayId: null });
    wc.loadURL(url);
    this.#emit(req.id); // initial state so the renderer header has something to show
  }

  /** Navigate a view to a new url. Late navigate after destroy is a benign race — warn, don't crash. */
  navigate(req: BrowserNavigateRequest): void {
    const entry = this.#views.get(req.id);
    if (!entry) {
      console.warn(`WebContentsViewManager: navigate of unknown view "${req.id}" (already destroyed?)`);
      return;
    }
    const url = assertHttpUrl(req.url);
    entry.view.webContents.loadURL(url);
  }

  /**
   * Position the view in the window owning `displayId`, re-parenting across a
   * monitor if the host changed (single parent per `WebContentsView`, so a cross
   * detaches from the old window and attaches to the new). Then apply the DIP rect.
   *
   * Benign-race: a setBounds for an unknown id (an in-flight push after destroy)
   * warns and returns — never throws out of the camera-write hot path. If the
   * target window is gone, the view is kept but the attach is skipped (warn).
   */
  setBounds(req: BrowserSetBoundsRequest): void {
    const entry = this.#views.get(req.id);
    if (!entry) {
      console.warn(`WebContentsViewManager: setBounds of unknown view "${req.id}" (already destroyed?)`);
      return;
    }

    if (entry.displayId !== req.displayId) {
      const next = this.#deps.getWindow(req.displayId);
      if (!next) {
        console.warn(`WebContentsViewManager: no window for displayId "${req.displayId}" — keeping view detached`);
        return;
      }
      if (entry.displayId !== null) {
        const prev = this.#deps.getWindow(entry.displayId);
        prev?.contentView.removeChildView(entry.view);
      }
      next.contentView.addChildView(entry.view);
      entry.displayId = req.displayId;
    }

    entry.view.setBounds(req.rect);
    // Content-zoom AFTER positioning: the page scales physically with the canvas,
    // not just the view box. Clamped to Electron's range so it never throws.
    entry.view.webContents.setZoomFactor(clampZoom(req.zoom));
  }

  /**
   * Destroy a view: detach from its host, close its `WebContents`, forget it.
   * Called ONLY on an explicit removeNode — NEVER on unmount (a placeholder
   * unmounting on monitor reassignment must keep its page state). Destroy of an
   * unknown id is a no-op (benign race; never throws).
   */
  destroy(req: { id: NodeId }): void {
    const entry = this.#views.get(req.id);
    if (!entry) return;
    this.#views.delete(req.id);
    if (entry.displayId !== null) {
      const host = this.#deps.getWindow(entry.displayId);
      host?.contentView.removeChildView(entry.view);
    }
    entry.view.webContents.close();
  }

  /** Close every view — called on app quit so no guest `WebContents` is orphaned.
   *  Detaches each from its host FIRST (mirroring {@link destroy}), so the window
   *  can't try to composite a closed `WebContents` before it is itself torn down. */
  destroyAll(): void {
    for (const entry of this.#views.values()) {
      if (entry.displayId !== null) {
        const host = this.#deps.getWindow(entry.displayId);
        host?.contentView.removeChildView(entry.view);
      }
      entry.view.webContents.close();
    }
    this.#views.clear();
  }

  get size(): number {
    return this.#views.size;
  }

  /** Build the node's {@link BrowserState} from the view's getters and broadcast it. */
  #emit(id: NodeId): void {
    const entry = this.#views.get(id);
    if (!entry) return;
    const wc = entry.view.webContents;
    this.#deps.broadcast({
      id,
      url: wc.getURL(),
      title: wc.getTitle(),
      canGoBack: wc.canGoBack(),
      canGoForward: wc.canGoForward(),
      loading: false,
    });
  }
}
