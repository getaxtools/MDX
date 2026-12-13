import { writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { privateWorkingSetMegabytes } from '../../support/appMemory';
import { withAppWebViewArguments } from '../../support/appWebViewArguments';
import { DesktopApp } from '../../support/DesktopApp';
import { largeDocument } from '../../support/largeDocuments';
import {
  recordLargeDocumentResult,
  scrollUntilDrawnMilliseconds,
} from '../../support/scrollUntilDrawnMilliseconds';
import { TestWorkspace } from '../../support/TestWorkspace';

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
/** A 1 MB document is readable within this long of asking for it. */
const OPEN_BUDGET_MS = 1500;
const COLLECTIONS = 3;
/**
 * The app's own webview arguments, plus a way to collect garbage before measuring, so the idle
 * memory is what the page keeps rather than what opening it left behind.
 */
const MEASURING_BROWSER_ARGUMENTS = withAppWebViewArguments('--js-flags=--expose-gc');

interface IdleMemory {
  readonly privateWorkingSetMegabytes: number;
  readonly heapMegabytes: number;
  readonly elements: number;
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

describe('Large documents in the preview, within budget', () => {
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

  function runningWorkspace(): TestWorkspace {
    if (!workspace) throw new Error('No workspace');
    return workspace;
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
      privateWorkingSetMegabytes: privateWorkingSetMegabytes(runningApp().toMeasure),
      heapMegabytes: heapBytes / BYTES_PER_MEGABYTE,
      elements,
    };
  }

  function describeMemory(memory: IdleMemory): string {
    return `private working set of all processes ${memory.privateWorkingSetMegabytes.toFixed(1)} MB, JS heap ${memory.heapMegabytes.toFixed(1)} MB, ${String(memory.elements)} elements`;
  }

  it('a 1 MB document opens within budget', async () => {
    const { browser } = await launchWith([]);
    await new MainWindowPage(browser).emptyStateText();
    const requestedAt = await browser.execute(() => performance.now());
    // Opened the way Explorer opens it in a running app; the time includes that second process.
    const handedOver = DesktopApp.launchSecondInstance({
      workspace: runningWorkspace(),
      documentFileNames: [LARGE_DOCUMENT],
    });
    // Timed in the page, at the first frame with a heading drawn, not its light form in a placeholder.
    const drawn = await browser.execute(
      () =>
        new Promise<{ at: number; text: string }>((resolve) => {
          const check = () => {
            const heading = [...document.querySelectorAll('main article h2')].find(
              (element) => element.closest('[data-placeholder]') === null,
            );
            if (heading) resolve({ at: performance.now(), text: heading.textContent });
            else requestAnimationFrame(check);
          };
          check();
        }),
    );
    await handedOver;
    const firstScreenMs = drawn.at - requestedAt;
    const scrollMs = await scrollUntilDrawnMilliseconds(browser, 1);
    recordLargeDocumentResult(
      `a 1 MB document: first screen ${firstScreenMs.toFixed(0)} ms after asking the running app to open it; a scroll to the end drawn in ${scrollMs.toFixed(0)} ms`,
    );

    expect(drawn.text).toBe('Section 1');
    expect(firstScreenMs).toBeLessThan(OPEN_BUDGET_MS);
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
    recordLargeDocumentResult(`idle, the empty app: ${describeMemory(empty)}`);
    recordLargeDocumentResult(
      `idle with a 10 KB document in the preview: ${describeMemory(withSmallDocument)}`,
    );
    recordLargeDocumentResult(
      `idle with a 1 MB document in the preview: ${describeMemory(withDocument)}; ${over(withDocument, empty)} MB over the empty app, ${over(withDocument, withSmallDocument)} MB over the 10 KB document`,
    );

    expect(withDocument.elements).toBeGreaterThan(empty.elements);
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
    recordLargeDocumentResult(
      `a 10 MB document: the longest frame while the rest is drawn took ${longestFrameMs.toFixed(0)} ms`,
    );

    expect(longestFrameMs).toBeLessThan(RESPONSIVE_FRAME_BUDGET_MS);
  });
});
