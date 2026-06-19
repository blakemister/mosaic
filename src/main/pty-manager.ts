import { spawn as spawnPty, type IPty } from 'node-pty';
import type { PtyData, PtyExit, PtySpawnRequest } from '@shared/types';

/** Sinks the manager pushes PTY output/exit into (wired to IPC broadcast in main). */
export type PtyEvents = {
  onData: (msg: PtyData) => void;
  onExit: (msg: PtyExit) => void;
};

/** Default shell per platform. On Windows this is PowerShell, the user's shell. */
const defaultShell = (): string =>
  process.platform === 'win32' ? 'powershell.exe' : (process.env['SHELL'] ?? 'bash');

const defaultCwd = (): string =>
  process.env['USERPROFILE'] ?? process.env['HOME'] ?? process.cwd();

/**
 * Owns the live `node-pty` processes, keyed by pane id. Electron-free on
 * purpose so its behaviour can be unit-tested with a real PTY.
 */
export class PtyManager {
  readonly #ptys = new Map<string, IPty>();
  readonly #events: PtyEvents;

  constructor(events: PtyEvents) {
    this.#events = events;
  }

  /**
   * Spawn a PTY for `id`, or no-op if one already exists. A node's PTY is spawned
   * once and attached by every window of its canvas, so spawn is idempotent: the
   * first window to mount the pane creates it; later mounts (other windows, or
   * the same window re-rendering the node after a reassignment) just re-attach.
   */
  spawn(req: PtySpawnRequest): void {
    if (this.#ptys.has(req.id)) return;

    const pty = spawnPty(req.shell ?? defaultShell(), [], {
      name: 'xterm-color',
      cols: req.cols,
      rows: req.rows,
      cwd: req.cwd ?? defaultCwd(),
      env: process.env as Record<string, string>,
    });

    this.#ptys.set(req.id, pty);
    pty.onData((data) => this.#events.onData({ id: req.id, data }));
    pty.onExit(({ exitCode, signal }) => {
      this.#ptys.delete(req.id);
      this.#events.onExit({ id: req.id, exitCode, signal });
    });
  }

  /** Write keystrokes to a PTY. Late writes after exit are a benign race — warn, don't crash. */
  write(id: string, data: string): void {
    const pty = this.#ptys.get(id);
    if (!pty) {
      console.warn(`PtyManager: write to unknown pty "${id}" (already exited?)`);
      return;
    }
    pty.write(data);
  }

  /** Resize a PTY (cols/rows). Same benign-race handling as write. */
  resize(id: string, cols: number, rows: number): void {
    const pty = this.#ptys.get(id);
    if (!pty) {
      console.warn(`PtyManager: resize of unknown pty "${id}" (already exited?)`);
      return;
    }
    pty.resize(cols, rows);
  }

  /** Kill a PTY. Idempotent: a no-op if it is already gone. */
  kill(id: string): void {
    const pty = this.#ptys.get(id);
    if (!pty) return;
    this.#ptys.delete(id);
    pty.kill();
  }

  /** Kill every PTY — called on app quit so no shell children are orphaned. */
  killAll(): void {
    for (const pty of this.#ptys.values()) pty.kill();
    this.#ptys.clear();
  }

  get size(): number {
    return this.#ptys.size;
  }
}
