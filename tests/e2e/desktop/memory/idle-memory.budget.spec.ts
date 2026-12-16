import { appendFileSync, mkdirSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { processRowsWithMemory } from '../../support/appMemory';
import {
  PROCESS_KINDS,
  privateWorkingSetByKind,
  webviewBrowserCommandLine,
} from '../../support/appProcessKinds';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

const RESULTS_FOLDER = 'C:/mdx-build/idle-memory';
const SETTLE_MS = 20_000;
const COLLECTIONS = 3;
const COLLECTION_GAP_MS = 1000;
/** Collects garbage on request, so the memory is what the page keeps rather than what starting left behind. */
const MEASURING_BROWSER_ARGUMENTS = '--js-flags=--expose-gc';
const TEST_TIMEOUT_MS = 120_000;

async function delay(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Kept outside the repository: the numbers go into the task notes by hand. */
function record(line: string) {
  mkdirSync(RESULTS_FOLDER, { recursive: true });
  appendFileSync(`${RESULTS_FOLDER}/idle-memory.txt`, `${new Date().toISOString()} ${line}\n`);
}

describe('idle memory', () => {
  let workspace: TestWorkspace | undefined;
  let app: DesktopApp | undefined;

  afterEach(async () => {
    await app?.quit();
    app = undefined;
    workspace?.remove();
    workspace = undefined;
  });

  it(
    'idle memory of the empty app',
    async () => {
      workspace = TestWorkspace.create();
      app = await DesktopApp.launch({
        workspace,
        build: 'release',
        environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: MEASURING_BROWSER_ARGUMENTS },
      });
      const { browser } = app;
      await new MainWindowPage(browser).emptyStateText();
      await delay(SETTLE_MS);
      for (let collection = 0; collection < COLLECTIONS; collection += 1) {
        await browser.execute(() => (globalThis as { gc?: () => void }).gc?.());
        await delay(COLLECTION_GAP_MS);
      }

      const processes = processRowsWithMemory();
      const { megabytesByKind, processCountByKind, totalMegabytes } = privateWorkingSetByKind(processes);
      const browserArguments = (webviewBrowserCommandLine(processes) ?? '')
        .split(' ')
        .filter((part) => part.startsWith('--') && !part.includes('\\'));

      const byKind = PROCESS_KINDS.map(
        (kind) =>
          `${kind} ${megabytesByKind[kind].toFixed(1)} MB (${String(processCountByKind[kind])} process${processCountByKind[kind] === 1 ? '' : 'es'})`,
      ).join(', ');
      record(
        `empty app, release-like build: private working set ${totalMegabytes.toFixed(1)} MB: ${byKind}; webview started with ${browserArguments.join(' ')}`,
      );
      expect(browserArguments).toContain(MEASURING_BROWSER_ARGUMENTS);
      expect(processCountByKind.app).toBe(1);
      expect(processCountByKind.renderer).toBeGreaterThan(0);
      expect(processCountByKind.gpu).toBeGreaterThan(0);
      expect(totalMegabytes).toBeGreaterThan(0);
    },
    TEST_TIMEOUT_MS,
  );
});
