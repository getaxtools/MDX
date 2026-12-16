import type { TestUserConfig } from 'vitest/config';

const APP_START_TIMEOUT_MS = 60_000;
const SPEC_TIMEOUT_MS = 90_000;

/** Shared by the normal desktop suite and the budget suite: both start the app, one spec file at a time. */
export const DESKTOP_SUITE_OPTIONS: TestUserConfig = {
  root: import.meta.dirname,
  environment: 'node',
  globalSetup: ['support/requireFixedNode.ts', 'support/removeUiTestCredentials.ts'],
  fileParallelism: false,
  // A fresh worker per spec file crashed now and then on Windows (exit 0xC0000409); every spec starts
  // its own app and profile, so sharing one worker loses no isolation.
  isolate: false,
  testTimeout: SPEC_TIMEOUT_MS,
  hookTimeout: APP_START_TIMEOUT_MS,
};
