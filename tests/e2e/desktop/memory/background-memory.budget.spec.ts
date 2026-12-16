import { appendFileSync, mkdirSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { processRowsWithMemory } from '../../support/appMemory';
import { privateWorkingSetByKind } from '../../support/appProcessKinds';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

const RESULTS_FOLDER = 'C:/mdx-build/idle-memory';
const SETTLE_MS = 20_000;
const PUT_AWAY_SETTLE_MS = 15_000;
const COLLECTIONS = 3;
const COLLECTION_GAP_MS = 1000;
const MEASURING_BROWSER_ARGUMENTS = '--js-flags=--expose-gc';
const TEST_TIMEOUT_MS = 150_000;
// Minimising alone gives back 1 to 2 MB and the low target about 20, so a smaller drop means it is not set.
const SMALLEST_DROP_MB = 8;

async function delay(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function record(line: string) {
  mkdirSync(RESULTS_FOLDER, { recursive: true });
  appendFileSync(`${RESULTS_FOLDER}/background-memory.txt`, `${new Date().toISOString()} ${line}\n`);
}

/** Windows trims the app process itself on minimise, so only the webview's own processes show the effect. */
function webviewMegabytes(): number {
  const { megabytesByKind, totalMegabytes } = privateWorkingSetByKind(processRowsWithMemory());
  return totalMegabytes - megabytesByKind.app;
}

describe('background memory', () => {
  let workspace: TestWorkspace | undefined;
  let app: DesktopApp | undefined;

  afterEach(async () => {
    await app?.quit();
    app = undefined;
    workspace?.remove();
    workspace = undefined;
  });

  it(
    'memory goes down while the window is minimised',
    async () => {
      workspace = TestWorkspace.create();
      app = await DesktopApp.launch({
        workspace,
        build: 'release',
        environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: MEASURING_BROWSER_ARGUMENTS },
      });
      const { browser } = app;
      const mainWindow = new MainWindowPage(browser);
      await mainWindow.emptyStateText();
      await delay(SETTLE_MS);
      for (let collection = 0; collection < COLLECTIONS; collection += 1) {
        await browser.execute(() => (globalThis as { gc?: () => void }).gc?.());
        await delay(COLLECTION_GAP_MS);
      }
      const visible = webviewMegabytes();

      await browser.minimizeWindow();
      await delay(PUT_AWAY_SETTLE_MS);
      const minimised = webviewMegabytes();

      await browser.maximizeWindow();
      await mainWindow.emptyStateText();
      const restored = webviewMegabytes();

      record(
        `empty app, release-like build, webview private working set: visible ${visible.toFixed(1)} MB, minimised ${minimised.toFixed(1)} MB, restored ${restored.toFixed(1)} MB`,
      );
      expect(visible - minimised).toBeGreaterThan(SMALLEST_DROP_MB);
    },
    TEST_TIMEOUT_MS,
  );
});
