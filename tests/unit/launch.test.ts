import { describe, it, expect } from 'vitest';
import { ALWAYS_SHOW_LAUNCH, shouldEnterWorkspace } from '../../src/shared/launch';

describe('shouldEnterWorkspace (launch-screen policy)', () => {
  it('ships defaulting to first-run-only', () => {
    expect(ALWAYS_SHOW_LAUNCH).toBe(false);
  });

  it('first run (no saved layout) shows the launch screen', () => {
    expect(shouldEnterWorkspace(false, false)).toBe(false);
  });

  it('a returning user (saved layout) opens straight into the workspace', () => {
    expect(shouldEnterWorkspace(true, false)).toBe(true);
  });

  it('the always-show toggle forces the launch screen on every launch', () => {
    expect(shouldEnterWorkspace(false, true)).toBe(false);
    expect(shouldEnterWorkspace(true, true)).toBe(false); // even for returning users
  });
});
