import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { privateWorkingSetMegabytes } from '../../support/appMemory';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { largeDocument } from '../../support/largeDocuments';
import { TestWorkspace } from '../../support/TestWorkspace';

const RESULTS_FOLDER = 'C:/mdx-build/large-documents';
const LARGE_DOCUMENT = 'one-megabyte.md';
const LARGE_DOCUMENT_BYTES = 1_000_000;
/** Made once, so that opening times do not include writing the document. */
const LARGE_DOCUMENT_TEXT = largeDocument(LARGE_DOCUMENT_BYTES);
/** The same kinds of block in a document drawn whole, which tells the cost of length from the cost of the kinds. */
const SMALL_DOCUMENT = 'ten-kilobytes.md';
const SMALL_DOCUMENT_TEXT = largeDocument(10_000);
const HUGE_DOCUMENT = 'ten-megabytes.md';
const HUGE_DOCUMENT_BYTES = 10_000_000;
const RESPONSIVE_WATCH_MS = 3000;
/** Longer than this, a click or a key waits visibly. */
const RESPONSIVE_FRAME_BUDGET_MS = 100;
const BYTES_PER_MEGABYTE = 1024 * 1024;
const OPEN_WAIT_MS = 60_000;
const SETTLE_MS = 10_000;
/** The app is started with the document, so its first screen may take the cold start and then the open. */
const COLD_START_BUDGET_MS = 1000;
const OPEN_BUDGET_MS = 1500;
const COLLECTIONS = 3;
const SCROLL_DRAW_WAIT_MS = 5000;
/**
 * The app's own webview arguments, plus a way to collect garbage before measuring, so the idle
 * memory is what the page keeps rather than what opening it left behind.
 */
const MEASURING_BROWSER_ARGUMENTS =
  '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --js-flags=--expose-gc';

interface IdleMemory {
  readonly privateWorkingSetMegabytes: number;
  readonly heapMegabytes: number;
  readonly elements: number;
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Kept outside the repository: the numbers go into the task notes by hand. */
function record(line: string) {
  mkdirSync(RESULTS_FOLDER, { recursive: true });
  appendFileSync(`${RESULTS_FOLDER}/large-documents.txt`, `${new Date().toISOString()} ${line}\n`);
}

describe('Large documents in the preview', () => {
  let workspace: TestWorkspace | undefined;
  let app: DesktopApp | undefined;

  afterEach(async () => {
    await closeApp();
    delete process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
  });

  async function closeApp() {
    await app?.quit();
    app = undefined;
    workspace?.remove();
    workspace = undefined;
  }

  function runningApp(): DesktopApp {
    if (!app) throw new Error('The app is not running');
    return app;
  }

  async function launchWith(documentFileNames: readonly string[]): Promise<DesktopApp> {
    workspace = TestWorkspace.create();
    writeFileSync(workspace.documentPath(LARGE_DOCUMENT), LARGE_DOCUMENT_TEXT);
    writeFileSync(workspace.documentPath(SMALL_DOCUMENT), SMALL_DOCUMENT_TEXT);
    app = await DesktopApp.launch({ workspace, documentFileNames });
    return app;
  }

  async function idleMemory(): Promise<IdleMemory> {
    await delay(SETTLE_MS);
    const { browser } = runningApp();
    for (let collection = 0; collection < COLLECTIONS; collection += 1) {
      await browser.execute(() => (globalThis as { gc?: () => void }).gc?.());
      await delay(1000);
    }
    const { heapBytes, elements } = await browser.execute(() => ({
      heapBytes: (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0,
      elements: document.getElementsByTagName('*').length,
    }));
    return {
      privateWorkingSetMegabytes: privateWorkingSetMegabytes(),
      heapMegabytes: heapBytes / BYTES_PER_MEGABYTE,
      elements,
    };
  }

  function describeMemory(memory: IdleMemory): string {
    return `private working set of all processes ${memory.privateWorkingSetMegabytes.toFixed(1)} MB, JS heap ${memory.heapMegabytes.toFixed(1)} MB, ${String(memory.elements)} elements`;
  }

  /**
   * Scrolls the document to a point between its start (0) and its end (1) and gives the time until
   * the text there is drawn: the middle of the screen shows the document, not a placeholder.
   */
  async function scrollUntilDrawnMilliseconds(fraction: number): Promise<number> {
    return runningApp().browser.execute(
      (scrolledFraction: number, waitMs: number) =>
        new Promise<number>((resolve, reject) => {
          const area = document.querySelector<HTMLElement>('main.document-area');
          if (!area) {
            reject(new Error('No document area'));
            return;
          }
          const startedAt = performance.now();
          area.scrollTop = scrolledFraction * (area.scrollHeight - area.clientHeight);
          const box = area.getBoundingClientRect();
          const isDrawn = () => {
            const shown = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            const isPlaceholder =
              shown?.closest('[aria-hidden="true"]') ?? shown?.matches('.document-sections');
            return shown?.closest('article') !== null && !isPlaceholder;
          };
          const check = () => {
            if (isDrawn()) resolve(performance.now() - startedAt);
            else if (performance.now() - startedAt > waitMs)
              reject(new Error('The scrolled-to text was never drawn'));
            else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        }),
      fraction,
      SCROLL_DRAW_WAIT_MS,
    );
  }

  it('a 1 MB document opens within budget', async () => {
    const launchedAt = Date.now();
    const { browser } = await launchWith([LARGE_DOCUMENT]);
    const firstHeading = browser.$('main article h2');
    await firstHeading.waitForExist({ timeout: OPEN_WAIT_MS });
    const firstScreenMs = Date.now() - launchedAt;
    const firstHeadingText = await firstHeading.getText();
    const scrollMs = await scrollUntilDrawnMilliseconds(1);
    record(
      `a 1 MB document: first screen ${String(firstScreenMs)} ms after the app started; a scroll to the end drawn in ${scrollMs.toFixed(0)} ms`,
    );

    expect(firstHeadingText).toBe('Section 1');
    expect(firstScreenMs).toBeLessThan(COLD_START_BUDGET_MS + OPEN_BUDGET_MS);
  });

  it('idle memory with a 1 MB document', async () => {
    process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = MEASURING_BROWSER_ARGUMENTS;
    await launchWith([]);
    const empty = await idleMemory();
    await closeApp();
    await (
      await launchWith([SMALL_DOCUMENT])
    ).browser
      .$('main article h2')
      .waitForExist({ timeout: OPEN_WAIT_MS });
    const withSmallDocument = await idleMemory();
    await closeApp();
    const { browser } = await launchWith([LARGE_DOCUMENT]);
    await browser.$('main article h2').waitForExist({ timeout: OPEN_WAIT_MS });
    const withDocument = await idleMemory();
    const over = (memory: IdleMemory, base: IdleMemory) =>
      (memory.privateWorkingSetMegabytes - base.privateWorkingSetMegabytes).toFixed(1);
    record(`idle, the empty app: ${describeMemory(empty)}`);
    record(`idle with a 10 KB document in the preview: ${describeMemory(withSmallDocument)}`);
    record(
      `idle with a 1 MB document in the preview: ${describeMemory(withDocument)}; ${over(withDocument, empty)} MB over the empty app, ${over(withDocument, withSmallDocument)} MB over the 10 KB document`,
    );

    expect(withDocument.elements).toBeGreaterThan(empty.elements);
  });

  it('scrolling through a placeholder shows its section', async () => {
    const { browser } = await launchWith([LARGE_DOCUMENT]);
    await browser.$('main article h2').waitForExist({ timeout: OPEN_WAIT_MS });

    const middleMs = await scrollUntilDrawnMilliseconds(0.5);
    record(`a 1 MB document: a scroll to the middle drawn in ${middleMs.toFixed(0)} ms`);

    expect(await findAccessibilityViolations(browser)).toEqual([]);
  });

  it('the window responds while the rest is drawn', async () => {
    workspace = TestWorkspace.create();
    writeFileSync(workspace.documentPath(HUGE_DOCUMENT), largeDocument(HUGE_DOCUMENT_BYTES));
    app = await DesktopApp.launch({ workspace, documentFileNames: [HUGE_DOCUMENT] });
    const { browser } = app;
    await browser.$('main article h2').waitForExist({ timeout: OPEN_WAIT_MS });

    const longestFrameMs = await browser.execute(
      (watchMs: number) =>
        new Promise<number>((resolve) => {
          const startedAt = performance.now();
          let previous = startedAt;
          let longest = 0;
          const frame = (now: number) => {
            longest = Math.max(longest, now - previous);
            previous = now;
            if (now - startedAt < watchMs) requestAnimationFrame(frame);
            else resolve(longest);
          };
          requestAnimationFrame(frame);
        }),
      RESPONSIVE_WATCH_MS,
    );
    record(
      `a 10 MB document: the longest frame while the rest is drawn took ${longestFrameMs.toFixed(0)} ms`,
    );

    expect(longestFrameMs).toBeLessThan(RESPONSIVE_FRAME_BUDGET_MS);
  });
});
