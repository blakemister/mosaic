import { defineConfig } from '@playwright/test';

// Electron is launched directly via `_electron` in the spec, so there are no
// browser projects and the suite runs serially (one app instance).
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  // Headed focal-zoom interaction tests (ctrl-zoom F2-A3/A4) intermittently hit a
  // Playwright quirk where a CSS-`scale()`d `.xterm` reports "outside the viewport"
  // and the click times out (the fixed canvas can't scroll). Retry so a transient
  // flake doesn't red the gate — a real regression still fails all attempts, and a
  // pass-on-retry is reported as "flaky" (surfaced, not masked). See tasks/todo.md.
  retries: 2,
  reporter: 'list',
});
