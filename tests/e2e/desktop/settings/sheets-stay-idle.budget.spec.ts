import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import {
  countsRenderer,
  countsWebViewProcesses,
  processorSecondsByKind,
  processorSecondsBetween,
  rendererSecondsBetween,
  processorSecondsByProcess,
} from '../../support/appProcessorTime';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

const RESULTS_FOLDER = 'C:/mdx-build/idle-cpu';
const LARGE_DOCUMENT = 'one-megabyte.md';
const LARGE_DOCUMENT_BYTES = 1_000_000;
const SECTIONS_PER_CODE_BLOCK = 100;
const LARGE_DOCUMENT_DRAW_WAIT_MS = 90_000;
const FRAME = '[aria-modal="true"][aria-labelledby]';
/** The last frames after the preview or a sheet has finished drawing. */
const AFTER_DRAWING_MS = 2_000;
/** Long enough to span several of the bursts seen after drawing, so one landing in it cannot dominate. */
const MEASURE_MS = 30_000;
/**
 * After drawing a long page the WebView renderer was observed to use CPU in single bursts of about 0.1 s,
 * with gaps of up to 12 s, for up to about 40 s (probably garbage collection and raster). A quiet stretch
 * longer than the longest gap seen is taken to show that the bursts are over.
 */
const SETTLE_WINDOW_MS = 3_000;
const QUIET_WINDOWS_IN_A_ROW = 10;
const SETTLE_TIMEOUT_MS = 90_000;
/**
 * Under 1% of one core, which the Task Manager Details tab, rounding a share of all cores to a whole
 * percent, shows as 0 on any machine with two or more cores. Only the page's renderer is held to it:
 * the WebView2 browser and GPU processes use about as much with no sheet open and are not the page's.
 */
const IDLE_BUDGET_PERCENT_OF_ONE_CORE = 1;
/**
 * Worst case: launch and draw up to about 182 s, then three cycles (no sheet and two sheets) of a settle
 * that can run to its 90 s timeout plus one window, the 30 s measurement and up to 3 s of drawing, about
 * 123 s each, plus the sheet draws.
 */
const TEST_TIMEOUT_MS = 600_000;

function largeDocument(bytes: number): string {
  const section = [
    '## Section',
    '',
    'A paragraph with **bold**, *italic*, `code` and a [link](https://example.com/) in it, long enough to wrap.',
    '',
    '- A point with $x^2$ inline math',
    '- Another point',
    '',
    '| Name | Value |',
    '| ---- | ----- |',
    '| Row | 3 |',
    '',
  ].join('\n');
  const codeBlock = ['```ts', 'const value = compute(1);', '```', ''].join('\n');
  const chapter = section.repeat(SECTIONS_PER_CODE_BLOCK) + codeBlock;
  return chapter.repeat(Math.ceil(bytes / chapter.length)).slice(0, bytes);
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitUntilDrawn(browser: WebdriverIO.Browser, timeout?: number): Promise<void> {
  await browser.waitUntil(
    () =>
      browser.execute(
        () =>
          document.querySelector('pre > code[class*="language-"]:not(.highlighted)') === null &&
          document.getAnimations().every((animation) => animation.playState !== 'running'),
      ),
    timeout === undefined ? {} : { timeout },
  );
  await delay(AFTER_DRAWING_MS);
}

/** Kept outside the repository: the numbers go into the task notes by hand. */
function record(line: string) {
  mkdirSync(RESULTS_FOLDER, { recursive: true });
  appendFileSync(`${RESULTS_FOLDER}/idle-cpu.txt`, `${new Date().toISOString()} ${line}\n`);
}

interface ProcessorUse {
  /** The renderer alone, which the budget applies to. */
  readonly percent: number;
  readonly totalPercent: number;
  readonly byKind: string;
}

async function processorUseOver(milliseconds: number): Promise<ProcessorUse> {
  const before = processorSecondsByProcess();
  const startedAt = Date.now();
  await delay(milliseconds);
  const after = processorSecondsByProcess();
  const elapsedSeconds = (Date.now() - startedAt) / 1000;
  expect(countsWebViewProcesses(after)).toBe(true);
  expect(countsRenderer(after)).toBe(true);
  const percent = (rendererSecondsBetween(before, after) / elapsedSeconds) * 100;
  const totalPercent = (processorSecondsBetween(before, after) / elapsedSeconds) * 100;
  const byKind = processorSecondsByKind(before, after)
    .map(([kind, seconds]) => `${kind} ${((seconds / elapsedSeconds) * 100).toFixed(2)}%`)
    .join(', ');
  return { percent, totalPercent, byKind };
}

interface Settling {
  readonly settled: boolean;
  readonly quietWindows: number;
  readonly elapsedMs: number;
}

async function waitUntilQuiet(): Promise<Settling> {
  const startedAt = Date.now();
  let quietWindows = 0;
  while (quietWindows < QUIET_WINDOWS_IN_A_ROW && Date.now() - startedAt < SETTLE_TIMEOUT_MS) {
    const { percent } = await processorUseOver(SETTLE_WINDOW_MS);
    quietWindows = percent < IDLE_BUDGET_PERCENT_OF_ONE_CORE ? quietWindows + 1 : 0;
  }
  return { settled: quietWindows >= QUIET_WINDOWS_IN_A_ROW, quietWindows, elapsedMs: Date.now() - startedAt };
}

async function idlePercentOfOneCore(situation: string): Promise<number> {
  const settling = await waitUntilQuiet();
  const seconds = (settling.elapsedMs / 1000).toFixed(0);
  const quietness = settling.settled
    ? `quiet after ${seconds} s`
    : `NOT quiet after ${seconds} s (${String(settling.quietWindows)}/${String(QUIET_WINDOWS_IN_A_ROW)} windows)`;
  const { percent, totalPercent, byKind } = await processorUseOver(MEASURE_MS);
  record(
    `a 1 MB document, ${situation}, ${quietness}: renderer ${percent.toFixed(2)}% of one core, whole app ${totalPercent.toFixed(2)}% (${(totalPercent / availableParallelism()).toFixed(3)}% of the machine; ${byKind})`,
  );
  return percent;
}

interface SheetOpening {
  readonly name: string;
  readonly open: (mainWindow: MainWindowPage) => Promise<void>;
}

const SHEETS: readonly SheetOpening[] = [
  { name: 'Keyboard Shortcuts', open: async (mainWindow) => mainWindow.pressShortcut('F1') },
  {
    name: 'New workspace, its name field focused',
    open: async (mainWindow) => {
      await mainWindow.searchInCommandPalette('>new workspace');
      await mainWindow.waitForCommandPaletteOption('New Workspace…');
      await mainWindow.pressShortcut('Enter');
    },
  },
];

describe('sheets stay idle', () => {
  let workspace: TestWorkspace | undefined;
  let app: DesktopApp | undefined;

  afterEach(async () => {
    await app?.quit();
    app = undefined;
    workspace?.remove();
    workspace = undefined;
  });

  async function openLargeDocument(): Promise<{ mainWindow: MainWindowPage; browser: WebdriverIO.Browser }> {
    workspace = TestWorkspace.create();
    writeFileSync(workspace.documentPath(LARGE_DOCUMENT), largeDocument(LARGE_DOCUMENT_BYTES));
    app = await DesktopApp.launch({ workspace, documentFileNames: [LARGE_DOCUMENT] });
    await app.browser.$('main article').waitForExist({ timeout: LARGE_DOCUMENT_DRAW_WAIT_MS });
    await waitUntilDrawn(app.browser, LARGE_DOCUMENT_DRAW_WAIT_MS);
    return { mainWindow: new MainWindowPage(app.browser), browser: app.browser };
  }

  it(
    'idle CPU stays 0% with a sheet open',
    async () => {
      const { mainWindow, browser } = await openLargeDocument();
      const withoutSheet = await idlePercentOfOneCore('no sheet');

      const withSheet: number[] = [];
      for (const sheet of SHEETS) {
        await sheet.open(mainWindow);
        await browser.$(FRAME).waitForDisplayed();
        await waitUntilDrawn(browser);
        withSheet.push(await idlePercentOfOneCore(`${sheet.name} open`));
        await mainWindow.pressShortcut('Escape');
        await browser.$(FRAME).waitForExist({ reverse: true });
      }

      expect(withoutSheet).toBeLessThan(IDLE_BUDGET_PERCENT_OF_ONE_CORE);
      for (const percent of withSheet) expect(percent).toBeLessThan(IDLE_BUDGET_PERCENT_OF_ONE_CORE);
    },
    TEST_TIMEOUT_MS,
  );
});
