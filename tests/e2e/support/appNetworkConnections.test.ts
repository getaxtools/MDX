import { describe, expect, it } from 'vitest';
import { outsideConnectionsOfTheApp, webviewProcessCount } from './appNetworkConnections';

const isWindows = process.platform === 'win32';
const PROCESS_QUERY_TIMEOUT_MS = 20_000;

describe('telling the webview processes of a data folder apart', () => {
  it.runIf(isWindows)(
    'reads a quote in the data folder as text, not as script',
    () => {
      expect(webviewProcessCount("no-such-folder-it's-$(exit 1)")).toBe(0);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    'reads wildcards in the data folder as text',
    () => {
      expect(webviewProcessCount('*[mdx]?*')).toBe(0);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    'looks up connections for a data folder holding a quote',
    () => {
      expect(() => outsideConnectionsOfTheApp("no-such-folder-it's")).not.toThrow();
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it('refuses an empty data folder, which every webview process would match', () => {
    expect(() => webviewProcessCount('')).toThrow('A webview data folder is needed');
  });
});
