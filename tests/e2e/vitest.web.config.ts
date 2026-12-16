import { defineConfig } from 'vitest/config';

const SPEC_TIMEOUT_MS = 60_000;
const POLL_TIMEOUT_MS = 10_000;
// Each worker runs a browser of its own; more of them at once only slow one another's page loads.
const MAX_BROWSERS = 6;

export default defineConfig({
  test: {
    name: 'web-ui',
    root: import.meta.dirname,
    include: ['web/specs/**/*.spec.ts'],
    environment: 'node',
    globalSetup: ['web/support/buildHarness.ts'],
    setupFiles: ['web/support/closeBrowserAfterEachFile.ts'],
    expect: { poll: { timeout: POLL_TIMEOUT_MS } },
    maxWorkers: MAX_BROWSERS,
    testTimeout: SPEC_TIMEOUT_MS,
    hookTimeout: SPEC_TIMEOUT_MS,
  },
});
