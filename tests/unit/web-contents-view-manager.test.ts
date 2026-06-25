import { describe, it, expect, vi } from 'vitest';
import {
  WebContentsViewManager,
  type GuestView,
  type GuestWebContents,
  type HostWindow,
} from '../../src/main/web-contents-view-manager';
import type { BrowserState } from '../../src/shared/types';

/** A fake guest webContents recording the event listeners it was wired with. */
type FakeWebContents = GuestWebContents & {
  listeners: Map<string, (...args: unknown[]) => void>;
  closed: boolean;
  loadedUrls: string[];
  windowOpenHandlerSet: boolean;
  /** Every `setZoomFactor` call, so a test can assert the content-zoom was applied. */
  zoomHistory: number[];
  /** History verbs invoked, in order — 'goBack' | 'goForward' | 'reload'. */
  navCalls: string[];
};

const makeWebContents = (
  overrides: Partial<{ url: string; title: string; canGoBack: boolean; canGoForward: boolean }> = {},
): FakeWebContents => {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  return {
    listeners,
    closed: false,
    loadedUrls: [],
    windowOpenHandlerSet: false,
    zoomHistory: [],
    navCalls: [],
    loadURL(url) {
      this.loadedUrls.push(url);
    },
    setWindowOpenHandler() {
      this.windowOpenHandlerSet = true;
    },
    on(event, listener) {
      listeners.set(event, listener);
    },
    getURL: () => overrides.url ?? 'https://example.com/',
    getTitle: () => overrides.title ?? 'Example',
    canGoBack: () => overrides.canGoBack ?? false,
    canGoForward: () => overrides.canGoForward ?? false,
    goBack() {
      this.navCalls.push('goBack');
    },
    goForward() {
      this.navCalls.push('goForward');
    },
    reload() {
      this.navCalls.push('reload');
    },
    setZoomFactor(factor) {
      this.zoomHistory.push(factor);
    },
    close() {
      this.closed = true;
    },
  };
};

type FakeView = GuestView & { webContents: FakeWebContents; boundsHistory: { x: number; y: number; width: number; height: number }[] };

const makeView = (wc: FakeWebContents = makeWebContents()): FakeView => ({
  webContents: wc,
  boundsHistory: [],
  setBounds(rect) {
    this.boundsHistory.push(rect);
  },
});

/** A fake host window whose contentView records add/remove of child views. */
const makeWindow = (): HostWindow & { added: GuestView[]; removed: GuestView[] } => {
  const added: GuestView[] = [];
  const removed: GuestView[] = [];
  return {
    added,
    removed,
    contentView: {
      addChildView: (v) => added.push(v),
      removeChildView: (v) => removed.push(v),
    },
  };
};

/** A harness: one view factory, a window registry by displayId, a broadcast spy. */
const harness = () => {
  const views: FakeView[] = [];
  const createView = vi.fn((): GuestView => {
    const v = makeView();
    views.push(v);
    return v;
  });
  const windows = new Map<string, HostWindow & { added: GuestView[]; removed: GuestView[] }>();
  const getWindow = (displayId: string) => windows.get(displayId);
  const states: BrowserState[] = [];
  const broadcast = (s: BrowserState): void => {
    states.push(s);
  };
  const manager = new WebContentsViewManager({ createView, getWindow, broadcast });
  return { manager, views, createView, windows, states };
};

const HTTPS = 'https://example.com/';

describe('WebContentsViewManager', () => {
  it('create is idempotent: two creates with the same id build exactly one view', () => {
    const { manager, createView } = harness();
    manager.create({ id: 'n1', url: HTTPS });
    manager.create({ id: 'n1', url: 'https://other.test/' });
    expect(createView).toHaveBeenCalledTimes(1);
    expect(manager.size).toBe(1);
  });

  it('create with a good https url succeeds and loads it; a non-http url throws', () => {
    const { manager, views } = harness();
    expect(() => manager.create({ id: 'ok', url: HTTPS })).not.toThrow();
    expect(views[0]?.webContents.loadedUrls).toContain(HTTPS);

    // assertHttpUrl rejects file: — the contract is "throws"; the IPC layer is
    // what catches it. No view is built for the bad url.
    expect(() => manager.create({ id: 'bad', url: 'file:///etc/passwd' })).toThrow();
    expect(manager.size).toBe(1);
  });

  it('create wires the security guards: window-open denied, non-http will-navigate prevented', () => {
    const { manager, views } = harness();
    manager.create({ id: 'sec', url: HTTPS });
    const wc = views[0]!.webContents;
    expect(wc.windowOpenHandlerSet).toBe(true);

    const willNavigate = wc.listeners.get('will-navigate');
    expect(willNavigate).toBeDefined();
    const prevent = vi.fn();
    willNavigate!({ preventDefault: prevent }, 'file:///evil');
    expect(prevent).toHaveBeenCalledTimes(1);
    willNavigate!({ preventDefault: prevent }, 'https://safe.test/');
    expect(prevent).toHaveBeenCalledTimes(1); // not called again for the http url
  });

  it('cancels a non-http(s) server REDIRECT (302 → file://) via will-redirect, reading the event url', () => {
    // will-navigate alone does NOT catch a server-side 302 redirect chain — a
    // separate will-redirect guard is required, or a 302 Location: file://… slips through.
    const { manager, views } = harness();
    manager.create({ id: 'r', url: HTTPS });
    const willRedirect = views[0]!.webContents.listeners.get('will-redirect');
    expect(willRedirect).toBeDefined();
    const prevent = vi.fn();
    // Modern event-object form: details.url carries the redirect target (the nit fix).
    willRedirect!({ url: 'file:///C:/Windows/x', preventDefault: prevent });
    expect(prevent).toHaveBeenCalledTimes(1);
    willRedirect!({ url: 'https://safe.test/next', preventDefault: prevent });
    expect(prevent).toHaveBeenCalledTimes(1); // an http(s) redirect is allowed
  });

  it('setBounds on an unknown id warns and does NOT throw (benign race)', () => {
    const { manager } = harness();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() =>
      manager.setBounds({ id: 'ghost', displayId: 'd1', rect: { x: 0, y: 0, width: 10, height: 10 }, zoom: 1 }),
    ).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('setBounds attaches the view to the window and applies the rect', () => {
    const { manager, windows, views } = harness();
    const win = makeWindow();
    windows.set('d1', win);

    manager.create({ id: 'n1', url: HTTPS });
    const rect = { x: 5, y: 7, width: 100, height: 200 };
    manager.setBounds({ id: 'n1', displayId: 'd1', rect, zoom: 1 });

    expect(win.added).toContain(views[0]);
    expect(views[0]!.boundsHistory).toEqual([rect]);
  });

  it('setBounds applies the content-zoom factor (page scales with the canvas)', () => {
    const { manager, windows, views } = harness();
    windows.set('d1', makeWindow());
    manager.create({ id: 'n1', url: HTTPS });
    manager.setBounds({ id: 'n1', displayId: 'd1', rect: { x: 0, y: 0, width: 10, height: 10 }, zoom: 1.6 });
    expect(views[0]!.webContents.zoomHistory).toEqual([1.6]);
  });

  it('setBounds clamps the content-zoom to Electron’s [0.25, 5] range', () => {
    const { manager, windows, views } = harness();
    windows.set('d1', makeWindow());
    manager.create({ id: 'n1', url: HTTPS });
    // A far zoom-out and an extreme zoom-in are both clamped so setZoomFactor never throws.
    manager.setBounds({ id: 'n1', displayId: 'd1', rect: { x: 0, y: 0, width: 1, height: 1 }, zoom: 0.05 });
    manager.setBounds({ id: 'n1', displayId: 'd1', rect: { x: 0, y: 0, width: 1, height: 1 }, zoom: 99 });
    expect(views[0]!.webContents.zoomHistory).toEqual([0.25, 5]);
  });

  it('setBounds re-parents (removes from old window, adds to new) when displayId changes', () => {
    const { manager, windows, views } = harness();
    const winA = makeWindow();
    const winB = makeWindow();
    windows.set('a', winA);
    windows.set('b', winB);

    manager.create({ id: 'n1', url: HTTPS });
    manager.setBounds({ id: 'n1', displayId: 'a', rect: { x: 0, y: 0, width: 10, height: 10 }, zoom: 1 });
    manager.setBounds({ id: 'n1', displayId: 'b', rect: { x: 1, y: 1, width: 10, height: 10 }, zoom: 1 });

    expect(winA.added).toContain(views[0]);
    expect(winA.removed).toContain(views[0]); // detached from the old window on the cross
    expect(winB.added).toContain(views[0]); // attached to the new window
  });

  it('setBounds keeps the view but skips attach when the target window is gone', () => {
    const { manager, views } = harness();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    manager.create({ id: 'n1', url: HTTPS });
    manager.setBounds({ id: 'n1', displayId: 'missing', rect: { x: 0, y: 0, width: 10, height: 10 }, zoom: 1 });
    expect(manager.size).toBe(1); // view not dropped
    expect(views[0]!.boundsHistory).toEqual([]); // no bounds applied (no host)
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('destroy closes the webContents, removes it from its host, and deletes it', () => {
    const { manager, windows, views } = harness();
    const win = makeWindow();
    windows.set('d1', win);
    manager.create({ id: 'n1', url: HTTPS });
    manager.setBounds({ id: 'n1', displayId: 'd1', rect: { x: 0, y: 0, width: 10, height: 10 }, zoom: 1 });

    manager.destroy({ id: 'n1' });
    expect(views[0]!.webContents.closed).toBe(true);
    expect(win.removed).toContain(views[0]);
    expect(manager.size).toBe(0);
  });

  it('destroy on an unknown id is a no-op (no throw)', () => {
    const { manager } = harness();
    expect(() => manager.destroy({ id: 'never' })).not.toThrow();
  });

  it('destroyAll detaches every attached view from its host, closes it, and clears the map', () => {
    const { manager, windows, views } = harness();
    const win = makeWindow();
    windows.set('d1', win);
    manager.create({ id: 'a', url: HTTPS });
    manager.create({ id: 'b', url: 'https://b.test/' });
    manager.setBounds({ id: 'a', displayId: 'd1', rect: { x: 0, y: 0, width: 10, height: 10 }, zoom: 1 });
    expect(manager.size).toBe(2);

    manager.destroyAll();
    expect(views.every((v) => v.webContents.closed)).toBe(true);
    // The attached view is detached BEFORE close — no window can composite a closed
    // WebContents between destroyAll() and windowManager.dispose() (use-after-free).
    expect(win.removed).toContain(views[0]);
    expect(manager.size).toBe(0);
  });

  it('survives "unmount": only destroy/destroyAll remove a view — there is no unmount path', () => {
    const { manager } = harness();
    manager.create({ id: 'persist', url: HTTPS });

    // A monitor reassignment is a placeholder unmount → remount: the renderer
    // re-issues create (idempotent no-op) and setBounds to the new window. None
    // of those drop the view; only an explicit destroy does.
    manager.create({ id: 'persist', url: HTTPS });
    manager.setBounds({ id: 'persist', displayId: 'd9', rect: { x: 0, y: 0, width: 1, height: 1 }, zoom: 1 });
    expect(manager.size).toBe(1); // page state preserved across the "unmount"

    // Structural guarantee: the only methods that shrink the map are destroy*.
    const removers = Object.getOwnPropertyNames(WebContentsViewManager.prototype).filter((m) =>
      /^destroy/.test(m),
    );
    expect(removers.sort()).toEqual(['destroy', 'destroyAll']);
  });

  it('did-navigate broadcasts a BrowserState built from the webContents getters', () => {
    const wc = makeWebContents({ url: 'https://nav.test/page', title: 'Nav Page' });
    const view = makeView(wc);
    const createView = vi.fn((): GuestView => view);
    const states: BrowserState[] = [];
    const manager = new WebContentsViewManager({
      createView,
      getWindow: () => undefined,
      broadcast: (s) => states.push(s),
    });

    manager.create({ id: 'nav', url: 'https://nav.test/page' });
    // create emits an initial state; fire did-navigate for a second emission.
    states.length = 0;
    wc.listeners.get('did-navigate')!();

    expect(states).toHaveLength(1);
    expect(states[0]).toEqual({
      id: 'nav',
      url: 'https://nav.test/page',
      title: 'Nav Page',
      canGoBack: false,
      canGoForward: false,
      loading: false,
    });
  });

  it('broadcasts canGoBack/canGoForward straight from the webContents getters', () => {
    const wc = makeWebContents({ canGoBack: true, canGoForward: true });
    const states: BrowserState[] = [];
    const manager = new WebContentsViewManager({
      createView: () => makeView(wc),
      getWindow: () => undefined,
      broadcast: (s) => states.push(s),
    });
    manager.create({ id: 'h', url: HTTPS }); // create emits the initial state
    expect(states.at(-1)).toMatchObject({ canGoBack: true, canGoForward: true });
  });

  it('navigate loads a validated http(s) url into an existing view; a non-http url throws', () => {
    const { manager, views } = harness();
    manager.create({ id: 'n1', url: HTTPS });
    manager.navigate({ id: 'n1', url: 'https://elsewhere.test/page' });
    expect(views[0]!.webContents.loadedUrls).toContain('https://elsewhere.test/page');
    // assertHttpUrl is the same gate as create — the IPC layer pre-validates, but the
    // manager re-asserts (defense in depth) so a file: url can never reach loadURL.
    expect(() => manager.navigate({ id: 'n1', url: 'file:///etc/passwd' })).toThrow();
  });

  it('goBack / goForward / reload drive the webContents verb on an existing view', () => {
    const { manager, views } = harness();
    manager.create({ id: 'n1', url: HTTPS });
    manager.goBack({ id: 'n1' });
    manager.goForward({ id: 'n1' });
    manager.reload({ id: 'n1' });
    expect(views[0]!.webContents.navCalls).toEqual(['goBack', 'goForward', 'reload']);
  });

  it('a nav verb / navigate on an unknown id warns and does NOT throw (benign race)', () => {
    const { manager } = harness();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => manager.goBack({ id: 'ghost' })).not.toThrow();
    expect(() => manager.goForward({ id: 'ghost' })).not.toThrow();
    expect(() => manager.reload({ id: 'ghost' })).not.toThrow();
    expect(() => manager.navigate({ id: 'ghost', url: HTTPS })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });

  it('did-start-loading / did-stop-loading flip the broadcast loading flag', () => {
    const wc = makeWebContents();
    const states: BrowserState[] = [];
    const manager = new WebContentsViewManager({
      createView: () => makeView(wc),
      getWindow: () => undefined,
      broadcast: (s) => states.push(s),
    });
    manager.create({ id: 'L', url: HTTPS });

    states.length = 0;
    wc.listeners.get('did-start-loading')!();
    expect(states.at(-1)?.loading).toBe(true);

    states.length = 0;
    wc.listeners.get('did-stop-loading')!();
    expect(states.at(-1)?.loading).toBe(false);

    // Idempotent: a repeated same-state event does not re-broadcast.
    states.length = 0;
    wc.listeners.get('did-stop-loading')!();
    expect(states).toHaveLength(0);
  });
});
