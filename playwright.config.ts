import { defineConfig } from '@playwright/test';

// Electron is launched directly via `_electron` in the spec, so there are no
// browser projects and the suite runs serially (one app instance).
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  reporter: 'list',
});
