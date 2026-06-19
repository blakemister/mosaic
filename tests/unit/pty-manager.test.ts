import { describe, it, expect } from 'vitest';
import { PtyManager } from '../../src/main/pty-manager';
import type { PtyData, PtyExit } from '../../src/shared/types';

/** Poll until `predicate` is true or we time out. */
const waitFor = (predicate: () => boolean, timeoutMs = 9000): Promise<void> =>
  new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = (): void => {
      if (predicate()) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error('waitFor timed out'));
      setTimeout(tick, 25);
    };
    tick();
  });

// These spawn a real PTY (node-pty's N-API prebuild), proven to load under both
// the system-Node and Electron ABIs.
describe('PtyManager (real PTY)', () => {
  it('spawns a shell, round-trips input → output, and kills on demand', async () => {
    const data: PtyData[] = [];
    const exits: PtyExit[] = [];
    const manager = new PtyManager({
      onData: (m) => data.push(m),
      onExit: (m) => exits.push(m),
    });

    const id = 'roundtrip';
    manager.spawn({ id, cols: 80, rows: 24 });
    expect(manager.size).toBe(1);

    // Wait for the shell to come up, then run a command. The `""` makes the
    // echoed input line differ from the command output, so a clean marker match
    // proves the shell actually executed the line (a true round-trip).
    await waitFor(() => data.length > 0);
    manager.write(id, 'echo MOSAIC_PTY""_OK\r');
    await waitFor(() => data.map((d) => d.data).join('').includes('MOSAIC_PTY_OK'));

    manager.kill(id);
    await waitFor(() => exits.length > 0);
    expect(exits[0]?.id).toBe(id);
    expect(manager.size).toBe(0);
  }, 20000);

  it('is idempotent: a duplicate spawn re-attaches (one PTY), kill of unknown is a no-op', () => {
    const manager = new PtyManager({ onData: () => {}, onExit: () => {} });
    manager.spawn({ id: 'dup', cols: 80, rows: 24 });
    expect(manager.size).toBe(1);

    expect(() => manager.spawn({ id: 'dup', cols: 80, rows: 24 })).not.toThrow();
    expect(manager.size).toBe(1); // still exactly one PTY for that id

    expect(() => manager.kill('never-spawned')).not.toThrow();

    manager.killAll();
    expect(manager.size).toBe(0);
  });
});
