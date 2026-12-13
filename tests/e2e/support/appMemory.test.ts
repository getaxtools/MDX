import { describe, expect, it } from 'vitest';
import { commandLineNamesFolder, privateWorkingSetMegabytes } from './appMemory';

const isWindows = process.platform === 'win32';
const PROCESS_QUERY_TIMEOUT_MS = 20_000;

const SOME_FOLDER = 'no-such-webview-data-folder';

describe('adding up the private working set of one launch of the app', () => {
  it.runIf(isWindows)(
    'counts the process it is given, so a real measurement is not silently zero',
    () => {
      const ourOwn = privateWorkingSetMegabytes({
        processId: process.pid,
        webviewDataFolder: SOME_FOLDER,
      });

      expect(ourOwn).toBeGreaterThan(1);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    'leaves out a process that is not the launch being measured',
    () => {
      const unusedProcessId = 0x7ffffffe;

      expect(
        privateWorkingSetMegabytes({
          processId: unusedProcessId,
          webviewDataFolder: SOME_FOLDER,
        }),
      ).toBe(0);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    'reads a quote in the data folder as text, not as script',
    () => {
      const withAQuote = privateWorkingSetMegabytes({
        processId: process.pid,
        webviewDataFolder: "no-such-folder-it's-$(exit 1)",
      });

      expect(withAQuote).toBeGreaterThan(1);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    'reads wildcards in the data folder as text',
    () => {
      const withWildcards = privateWorkingSetMegabytes({
        processId: process.pid,
        webviewDataFolder: '*[mdx]?*',
      });

      expect(withWildcards).toBeGreaterThan(1);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it('refuses a measurement without a data folder, rather than measuring the wrong processes', () => {
    expect(() => privateWorkingSetMegabytes({ processId: 1234, webviewDataFolder: '' })).toThrow(
      'data folder',
    );
  });

  it('refuses a process id that cannot name a process', () => {
    expect(() => privateWorkingSetMegabytes({ processId: 0, webviewDataFolder: SOME_FOLDER })).toThrow(
      'process id',
    );
  });
});

describe("telling one launch's webview processes from another's", () => {
  const FOLDER = 'C:\\Temp\\mdx-ui-test-webview\\4321-1';

  it.runIf(isWindows)(
    'counts a webview started on the folder, however the command line quotes it',
    () => {
      expect(commandLineNamesFolder(`x --user-data-dir="${FOLDER}" y`, FOLDER)).toBe(true);
      expect(commandLineNamesFolder(`x --user-data-dir=${FOLDER} /prefetch:4`, FOLDER)).toBe(true);
      expect(commandLineNamesFolder(`x --database=${FOLDER}\\Crashpad`, FOLDER)).toBe(true);
      expect(commandLineNamesFolder(`x --user-data-dir=${FOLDER}`, FOLDER)).toBe(true);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    'leaves out a later launch whose folder merely starts with this one',
    () => {
      expect(commandLineNamesFolder(`x --user-data-dir="${FOLDER}0" y`, FOLDER)).toBe(false);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    "finds the launch's own folder even after a longer one that only starts the same",
    () => {
      expect(commandLineNamesFolder(`a ${FOLDER}0 b "${FOLDER}" c`, FOLDER)).toBe(true);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    'matches nothing at all when it is given no folder, rather than never finishing',
    () => {
      expect(commandLineNamesFolder(`x --user-data-dir="${FOLDER}"`, '')).toBe(false);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    'counts out a webview of another launch entirely',
    () => {
      expect(commandLineNamesFolder('x --user-data-dir="C:\\Temp\\other\\9-9"', FOLDER)).toBe(false);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );
});
