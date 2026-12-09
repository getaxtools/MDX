import { describe, expect, it } from 'vitest';
import {
  outsideConnectionsOfTheApp,
  watchOutsideConnectionsOfTheApp,
  webviewProcessCount,
} from './appNetworkConnections';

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

  it.runIf(isWindows)(
    'completes a look for a data folder holding a quote before the watch counts as started',
    async () => {
      const watch = await watchOutsideConnectionsOfTheApp("no-such-folder-it's-$(exit 1)");
      await new Promise((resolve) => setTimeout(resolve, 1_000));

      const result = await watch.stop();

      expect(result.passes).toBeGreaterThan(0);
      expect(result.mostWebviewProcessesInAPass).toBe(0);
      expect(result.connections).toEqual([]);
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it.runIf(isWindows)(
    'tells a watch that ended on its own before it was stopped',
    async () => {
      const watch = await watchOutsideConnectionsOfTheApp('no-such-folder', { deadlineMs: 1 });
      await new Promise((resolve) => setTimeout(resolve, 3_000));

      await expect(watch.stop()).rejects.toThrow('ended before it was stopped');
    },
    PROCESS_QUERY_TIMEOUT_MS,
  );

  it('refuses an empty data folder for a background watch', async () => {
    await expect(watchOutsideConnectionsOfTheApp('')).rejects.toThrow('A webview data folder is needed');
  });

  it('refuses an empty data folder, which every webview process would match', () => {
    expect(() => webviewProcessCount('')).toThrow('A webview data folder is needed');
  });
});
