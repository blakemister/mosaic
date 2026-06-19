import { describe, it, expect } from 'vitest';
import { APP_NAME } from '../../src/shared/constants';

// Scaffold smoke test: proves vitest runs and TS module resolution into
// src/shared works. Superseded by the geometry/store suites in later tasks.
describe('toolchain smoke', () => {
  it('resolves shared modules and runs assertions', () => {
    expect(APP_NAME).toBe('Mosaic');
  });
});
