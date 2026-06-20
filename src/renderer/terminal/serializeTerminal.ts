/**
 * Serialize an xterm buffer (visible + scrollback) to text — the read-only seam
 * the terminal E2E reads via `window.__terminals[id]()`. Typed against the minimal
 * buffer shape it actually touches (not the full `Terminal`) so it stays pure and
 * unit-testable without constructing a real xterm.
 */
type TerminalLike = {
  buffer: {
    active: {
      length: number;
      getLine: (index: number) => { translateToString: (trimRight: boolean) => string } | undefined;
    };
  };
};

export const serializeTerminal = (term: TerminalLike): string => {
  const buf = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i++) {
    lines.push(buf.getLine(i)?.translateToString(true) ?? '');
  }
  return lines.join('\n');
};
