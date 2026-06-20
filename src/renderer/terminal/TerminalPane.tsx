import { memo, useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import { usePty } from './usePty';

/** Serialize the visible + scrollback buffer to text (read-only E2E seam). */
const serializeTerminal = (term: Terminal): string => {
  const buf = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i++) {
    lines.push(buf.getLine(i)?.translateToString(true) ?? '');
  }
  return lines.join('\n');
};

/**
 * A single interactive terminal pane: an xterm bound to a main-process PTY.
 * Keystrokes flow to the PTY; PTY output renders live; the pane stays sized to
 * its container (fit → SIGWINCH); the PTY outlives the pane and is reaped only
 * by killAll on quit (so reassigning a monitor never ends a live session).
 */
const TerminalPaneView = ({ id }: { id: string }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);

  const pty = usePty(id, {
    onData: (data) => termRef.current?.write(data),
    onExit: () => termRef.current?.writeln('\r\n\x1b[2m[process exited]\x1b[0m'),
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      allowProposedApi: true,
      theme: { background: '#0b0d12', foreground: '#e6e9ef', cursor: '#e6e9ef' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);

    // GPU renderer for many panes; silently fall back if WebGL is unavailable.
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // canvas/DOM renderer remains in place
    }

    termRef.current = term;
    fit.fit();
    term.focus();

    // Copy the selection on Ctrl+Shift+C (Ctrl+C must stay SIGINT). Paste is
    // xterm's default Ctrl+V handling, so it needs no binding here.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown' && e.ctrlKey && e.shiftKey && e.code === 'KeyC') {
        const selection = term.getSelection();
        if (selection) void navigator.clipboard.writeText(selection);
        return false;
      }
      return true;
    });

    (window.__terminals ??= {})[id] = () => serializeTerminal(term);

    // Keystrokes route to the PTY by id, so any window showing this node can
    // drive it; only the focused xterm fires onData, so input stays single.
    const keystrokes = term.onData((data) => pty.input(data));

    // Spawn is idempotent in main: the first window to mount this node creates
    // the PTY; every other window attaches to its broadcast output.
    void pty.spawn(term.cols, term.rows).catch((err: unknown) => {
      term.writeln(`\r\n\x1b[31mFailed to start shell: ${String(err)}\x1b[0m`);
    });

    // Keep the PTY's size in lockstep with the pane. fit() only changes the grid
    // when the pixel size crosses a cell boundary, so skip the IPC + SIGWINCH on
    // the common sub-cell ticks where cols/rows are unchanged.
    let lastCols = term.cols;
    let lastRows = term.rows;
    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
        if (term.cols !== lastCols || term.rows !== lastRows) {
          lastCols = term.cols;
          lastRows = term.rows;
          pty.resize(term.cols, term.rows);
        }
      } catch {
        // pane detached mid-resize
      }
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      keystrokes.dispose();
      // Don't kill the PTY when a pane unmounts (reassignment, window close, a
      // node panned out of view): the shell outlives any single view and is
      // reaped by killAll on quit. This avoids losing a live session on reassign.
      term.dispose();
      termRef.current = null;
      delete window.__terminals?.[id];
    };
  }, [id, pty]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
};

/**
 * Memoized on `id` (its only, stable prop): CanvasView re-renders on every
 * camera/drag broadcast, but a pane's xterm subtree must not reconcile per frame
 * — only the outer node div's transform needs to update.
 */
export const TerminalPane = memo(TerminalPaneView);
