import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import {
  type ConnectionWatch,
  type ConnectionWatchResult,
  watchOutsideConnectionsOfTheApp,
  webviewProcessCount,
} from '../../support/appNetworkConnections';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';
import { waitForWebViewToRelease } from '../../support/waitForWebViewToRelease';

/** Long enough for the webview's own start-up work, such as looking for updates or settings, to show. */
const NETWORK_WATCH_MS = 15_000;
const WEBVIEW_RELEASE_TIMEOUT_MS = 15_000;
const TEST_TIMEOUT_MS = 120_000;

describe('privacy while starting', () => {
  let workspace: TestWorkspace | undefined;
  let app: DesktopApp | undefined;
  let webviewProfileFolder: string | undefined;
  let watch: ConnectionWatch | undefined;

  afterEach(async () => {
    await watch?.end();
    watch = undefined;
    await app?.quit();
    app = undefined;
    workspace?.remove();
    workspace = undefined;
    if (webviewProfileFolder) {
      await waitForWebViewToRelease(webviewProfileFolder, WEBVIEW_RELEASE_TIMEOUT_MS);
      rmSync(webviewProfileFolder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
    webviewProfileFolder = undefined;
  });

  /**
   * Starts the app and gathers every outside connection its processes hold from before it starts
   * until a while after the start page is shown.
   */
  async function connectionsWhileStarting(
    profileFolder: string,
  ): Promise<{ seen: ConnectionWatchResult; webviews: number }> {
    const runningWorkspace = workspace ?? TestWorkspace.create();
    workspace = runningWorkspace;
    const folderName = basename(profileFolder);
    const runningWatch = await watchOutsideConnectionsOfTheApp(folderName);
    watch = runningWatch;
    const runningApp = await DesktopApp.launch({
      workspace: runningWorkspace,
      environment: { WEBVIEW2_USER_DATA_FOLDER: profileFolder },
    });
    app = runningApp;
    await new MainWindowPage(runningApp.browser).emptyStateText();
    await new Promise((resolve) => setTimeout(resolve, NETWORK_WATCH_MS));
    const seen = await runningWatch.stop();
    watch = undefined;
    const webviews = webviewProcessCount(folderName);
    await runningApp.quit();
    app = undefined;
    await waitForWebViewToRelease(profileFolder, WEBVIEW_RELEASE_TIMEOUT_MS);
    return { seen, webviews };
  }

  it(
    'opens no connection outside the machine while starting',
    async () => {
      webviewProfileFolder = mkdtempSync(join(tmpdir(), 'mdx-start-network-'));

      const firstStart = await connectionsWhileStarting(webviewProfileFolder);
      const secondStart = await connectionsWhileStarting(webviewProfileFolder);

      expect(firstStart.webviews).toBeGreaterThan(0);
      expect(secondStart.webviews).toBeGreaterThan(0);
      expect(firstStart.seen.mostWebviewProcessesInAPass).toBeGreaterThan(0);
      expect(secondStart.seen.mostWebviewProcessesInAPass).toBeGreaterThan(0);
      expect(firstStart.seen.connections).toEqual([]);
      expect(secondStart.seen.connections).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
