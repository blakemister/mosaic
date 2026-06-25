/**
 * The one IPC contract. Imported by main, preload, and renderer so both ends
 * of every channel stay in lockstep. Channel names live here; message payload
 * types are added incrementally as each slice needs them (PTY in M1, Display /
 * Canvas / Assignment in M2 / M3).
 */

import type { CanvasAction, DragState, NodeId, Scene } from './canvas';
import type { DipRect } from './ipc-guards';

/** Renderer→main request/response channels (ipcRenderer.invoke / ipcMain.handle). */
export const IpcChannel = {
  /** Liveness round-trip used by the smoke test. */
  Ping: 'mosaic:ping',
} as const;

export type IpcChannelName = (typeof IpcChannel)[keyof typeof IpcChannel];

// ───────────────────────────── PTY (terminal) ──────────────────────────────
// A pane owns one PTY, addressed by a renderer-generated `id`. Commands flow
// renderer→main; output/exit events flow main→renderer (broadcast to every
// window of the PTY's canvas once spanning lands in M3).

export const PtyChannel = {
  /** renderer → main (invoke): create a PTY; resolves when spawned, rejects on failure. */
  Spawn: 'pty:spawn',
  /** renderer → main (send): write user keystrokes to a PTY. */
  Input: 'pty:input',
  /** renderer → main (send): resize a PTY (cols/rows) → SIGWINCH + reflow. */
  Resize: 'pty:resize',
  /** main → renderer (send): a PTY produced output. */
  Data: 'pty:data',
  /** main → renderer (send): a PTY process exited. */
  Exit: 'pty:exit',
} as const;

export type PtyChannelName = (typeof PtyChannel)[keyof typeof PtyChannel];

/** Spawn a PTY. `shell`/`cwd` are filled by main (PowerShell + home dir on Windows). */
export type PtySpawnRequest = {
  id: string;
  cols: number;
  rows: number;
  shell?: string;
  cwd?: string;
};

export type PtyInput = { id: string; data: string };
export type PtyResize = { id: string; cols: number; rows: number };
export type PtyData = { id: string; data: string };
export type PtyExit = { id: string; exitCode: number; signal?: number };

/** Returned by event subscriptions so the renderer can detach the listener. */
export type Unsubscribe = () => void;

// ───────────────────────────── Displays ────────────────────────────────────
// A normalized view of the OS display layout. The main-process DisplayManager
// reads Electron's `screen` and maps each native display onto this shape; the
// fingerprint (label + resolution + position) is stable across reboot/replug so
// monitor→canvas assignments survive (SPEC §Baked-in defaults). `bounds` is
// defined structurally here on purpose — geometry.ts owns the canonical
// `Bounds`; the two are unified in M3.

/** One display in the OS virtual-desktop coordinate space. */
export type Display = {
  /** Electron's per-session numeric display id, stringified. Volatile across reboots. */
  id: string;
  /** Human-readable monitor label (e.g. the vendor/model or seat name). */
  label: string;
  /** Position + size in the OS virtual-desktop (DIP) space — the Windows arrangement. */
  bounds: { x: number; y: number; width: number; height: number };
  /** DPI scale (1 = 100%, 1.5 = 150%, …). */
  scaleFactor: number;
  /** Clockwise rotation in degrees: 0 | 90 | 180 | 270. */
  rotation: number;
  /** Stable identity (label + resolution + position) for persisting assignments. */
  fingerprint: string;
};

/** The normalized collection of displays emitted by the DisplayManager. */
export type DisplaySet = {
  /** Every display, in a stable order (by bounds, leftmost-topmost first). */
  displays: Display[];
  /** Fingerprint of the display whose `id` matches Electron's primary display. */
  primaryFingerprint: string | null;
};

// ───────────────────────────── canvas (M3) ─────────────────────────────────
// The canvas world (assignments, cameras, nodes) lives in main as the single
// source of truth; renderers mirror it. State is pushed full-snapshot on every
// change — it's small, and pan/zoom must stay <16ms (SPEC criterion 6).

export const CanvasChannel = {
  /** renderer → main (invoke): fetch the current CanvasState (on window mount). */
  GetState: 'canvas:get-state',
  /** renderer → main (send): apply a CanvasAction to the source of truth. */
  Action: 'canvas:action',
  /** main → renderer (send): the new CanvasState after any change. */
  State: 'canvas:state',
  /** renderer → main (send): switch the launch screen ↔ workspace for all windows. */
  SetEntered: 'canvas:set-entered',
  /** renderer → main (send): lock/unlock the fixed "default desktop" for all windows. */
  SetLocked: 'canvas:set-locked',
  /** renderer → main (send): set/clear the in-flight cross-window node drag. */
  SetDrag: 'canvas:set-drag',
} as const;

export type CanvasChannelName = (typeof CanvasChannel)[keyof typeof CanvasChannel];

// ───────────────────────────── browser node ────────────────────────────────
// A `browser` node owns one out-of-process `WebContentsView` in main, addressed
// by a renderer-generated node id (DECISION §NODE-RENDER INTERFACE). Commands
// flow renderer→main; the per-node State (url/title/nav flags) flows main→
// renderer (broadcast to every window, each filters by node id). The view's
// pixels are positioned by main from a `rect` the renderer alone evaluates —
// main is a dumb applier, so it owns no transform math and cannot drift.

export const BrowserChannel = {
  /** renderer → main (send): position the view (DIP rect) in a given window. */
  SetBounds: 'browser:set-bounds',
  /** main → renderer (send): a view's url/title/navigation state changed. */
  State: 'browser:state',
  /** renderer → main (send): navigate an EXISTING view back one history entry. */
  GoBack: 'browser:go-back',
  /** renderer → main (send): navigate an EXISTING view forward one history entry. */
  GoForward: 'browser:go-forward',
  /** renderer → main (send): reload an EXISTING view. */
  Reload: 'browser:reload',
  /** renderer → main (send): navigate an EXISTING view to a new http(s) url. */
  Navigate: 'browser:navigate',
  // The nav verbs act on an ALREADY-LIVE view by id (validated http(s) for
  // Navigate); they never create or destroy one. The view LIFECYCLE stays
  // MAIN-driven (create/destroy on addNode/removeNode in registerCanvasIpc), so the
  // renderer can't create or destroy a live node's view out from under it.
} as const;

export type BrowserChannelName = (typeof BrowserChannel)[keyof typeof BrowserChannel];

/** Main builds a browser node's view + loads its url on addNode (NOT renderer-driven). */
export type BrowserCreateRequest = { id: NodeId; url: string };
/** Position + content-zoom for a view. `zoom` is the page's `setZoomFactor`, so the
 *  page content scales physically with the canvas, not just the view box. */
export type BrowserSetBoundsRequest = { id: NodeId; displayId: string; rect: DipRect; zoom: number };
/** Address a live view by id — back/forward/reload. */
export type BrowserNavRequest = { id: NodeId };
/** Navigate a live view to a new http(s) url (re-validated in main before loadURL). */
export type BrowserNavigateRequest = { id: NodeId; url: string };

/** A browser node's live state, pushed to renderers for header/nav-affordance UI. */
export type BrowserState = {
  id: NodeId;
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
};

// ───────────────────────────── files node ──────────────────────────────────
// A `files` node is a DOM file browser rooted at the main-process ROOT (the
// user's home dir). Unlike pty/browser it is STATELESS: the renderer asks for a
// directory listing or a file's contents on demand (renderer→main INVOKE), main
// reads the disk and replies. There is no long-lived per-node main state, no
// watcher, nothing to reap. Every path is confined to the root in main BEFORE any
// `fs` call; an `fs` error rejects the invoke and surfaces in the pane.

export const FilesChannel = {
  /** renderer → main (invoke): list a directory's entries; resolves or rejects. */
  ReadDir: 'files:read-dir',
  /** renderer → main (invoke): read a file's text content; resolves or rejects. */
  ReadFile: 'files:read-file',
  /** renderer → main (invoke): write UTF-8 text to a file (confined); resolves or rejects. */
  WriteFile: 'files:write',
} as const;

export type FilesChannelName = (typeof FilesChannel)[keyof typeof FilesChannel];

/** Read a directory. An empty `path` means "the allowed root" (see files-manager). */
export type FilesReadDirRequest = { id: NodeId; path: string };
/** Read a file's UTF-8 text content. */
export type FilesReadFileRequest = { id: NodeId; path: string };
/** Write UTF-8 `content` to `path` (the editor's Ctrl+S). The path is confined to
 *  the root in main BEFORE the write, exactly like a read. */
export type FilesWriteRequest = { id: NodeId; path: string; content: string };

/** One entry in a directory listing — enough to render a row and navigate/open it. */
export type DirEntry = { name: string; path: string; isDirectory: boolean };
/** A directory listing: the resolved dir path + its entries. */
export type FilesReadDirResult = { path: string; entries: DirEntry[] };
/** A file's contents: the resolved file path + its UTF-8 text. */
export type FilesReadFileResult = { path: string; content: string };
/** The result of a write: the resolved (confined) path that was written. */
export type FilesWriteResult = { path: string };

// ───────────────────────────── window.mosaic ───────────────────────────────

/** The typed surface the preload exposes on `window.mosaic`. */
export type MosaicApi = {
  ping: () => Promise<'pong'>;
  pty: {
    /** Create a PTY; resolves once spawned, rejects if main fails to spawn it. */
    spawn: (req: PtySpawnRequest) => Promise<void>;
    /** Write user keystrokes to a PTY (fire-and-forget). */
    input: (msg: PtyInput) => void;
    /** Resize a PTY → SIGWINCH + reflow (fire-and-forget). */
    resize: (msg: PtyResize) => void;
    /** Subscribe to PTY output; returns an unsubscribe. */
    onData: (listener: (msg: PtyData) => void) => Unsubscribe;
    /** Subscribe to PTY exit; returns an unsubscribe. */
    onExit: (listener: (msg: PtyExit) => void) => Unsubscribe;
  };
  canvas: {
    /** Fetch the current scene (renderer mount). */
    getState: () => Promise<Scene>;
    /** Dispatch an action to the main-process source of truth. */
    dispatch: (action: CanvasAction) => void;
    /** Subscribe to scene pushes; returns an unsubscribe. */
    onState: (listener: (scene: Scene) => void) => Unsubscribe;
    /** Switch the launch screen ↔ workspace for all windows. */
    setEntered: (entered: boolean) => void;
    /** Lock/unlock the fixed "default desktop" for all windows. */
    setLocked: (locked: boolean) => void;
    /** Set/clear the in-flight cross-window node drag (null ends it). */
    setDrag: (drag: DragState | null) => void;
  };
  browser: {
    /** Position the view (DIP rect) in a given window (fire-and-forget). */
    setBounds: (req: BrowserSetBoundsRequest) => void;
    /** Subscribe to a view's url/title/nav-state pushes; returns an unsubscribe. */
    onState: (listener: (s: BrowserState) => void) => Unsubscribe;
    /** Navigate a live view back one history entry (fire-and-forget). */
    goBack: (id: NodeId) => void;
    /** Navigate a live view forward one history entry (fire-and-forget). */
    goForward: (id: NodeId) => void;
    /** Reload a live view (fire-and-forget). */
    reload: (id: NodeId) => void;
    /** Navigate a live view to a new http(s) url (fire-and-forget; re-validated in main). */
    navigate: (req: BrowserNavigateRequest) => void;
  };
  files: {
    /** List a directory's entries (empty path ⇒ the root). Rejects on an fs error. */
    readDir: (req: FilesReadDirRequest) => Promise<FilesReadDirResult>;
    /** Read a file's UTF-8 text. Rejects on an fs error (missing, too big, …). */
    readFile: (req: FilesReadFileRequest) => Promise<FilesReadFileResult>;
    /** Write UTF-8 text to a file (confined). Rejects on an fs error / oversize. */
    write: (req: FilesWriteRequest) => Promise<FilesWriteResult>;
  };
};
