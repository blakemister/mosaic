import { describe, it, expect } from 'vitest';
import { serializeTerminal } from '../../src/renderer/terminal/serializeTerminal';

/** A fake xterm buffer: each row is a string, or undefined to exercise the fallback. */
const fakeTerm = (rows: (string | undefined)[]) => ({
  buffer: {
    active: {
      length: rows.length,
      getLine: (i: number) => {
        const row = rows[i];
        return row === undefined ? undefined : { translateToString: () => row };
      },
    },
  },
});

describe('serializeTerminal', () => {
  it('joins every buffer row (incl. scrollback) with newlines', () => {
    expect(serializeTerminal(fakeTerm(['$ echo hi', 'hi', '$ ']))).toBe('$ echo hi\nhi\n$ ');
  });

  it('substitutes an empty line for a missing buffer line (the ?? "" fallback)', () => {
    expect(serializeTerminal(fakeTerm(['a', undefined, 'c']))).toBe('a\n\nc');
  });

  it('is an empty string for an empty buffer', () => {
    expect(serializeTerminal(fakeTerm([]))).toBe('');
  });
});
