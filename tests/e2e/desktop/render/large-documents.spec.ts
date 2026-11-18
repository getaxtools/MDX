import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { privateWorkingSetMegabytes } from '../../support/appMemory';
import { DesktopApp } from '../../support/DesktopApp';
import { largeDocument } from '../../support/largeDocuments';
import { TestWorkspace } from '../../support/TestWorkspace';

const RESULTS_FOLDER = 'C:/mdx-build/large-documents';
const LARGE_DOCUMENT = 'one-megabyte.md';
const LARGE_DOCUMENT_BYTES = 1_000_000;
const BYTES_PER_MEGABYTE = 1024 * 1024;
const OPEN_WAIT_MS = 60_000;
const SETTLE_MS = 10_000;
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
    writeFileSync(workspace.documentPath(LARGE_DOCUMENT), largeDocument(LARGE_DOCUMENT_BYTES));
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
    const scrollMs = await scrollUntilDrawnMilliseconds(1);
    record(
      `a 1 MB document: first screen ${String(firstScreenMs)} ms after the app started; a scroll to the end drawn in ${scrollMs.toFixed(0)} ms`,
    );

    expect(await firstHeading.getText()).toBe('Section 1');
  });

  it('idle memory with a 1 MB document', async () => {
    process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = MEASURING_BROWSER_ARGUMENTS;
    await launchWith([]);
    const empty = await idleMemory();
    await closeApp();
    const { browser } = await launchWith([LARGE_DOCUMENT]);
    await browser.$('main article h2').waitForExist({ timeout: OPEN_WAIT_MS });
    const withDocument = await idleMemory();
    record(`idle, the empty app: ${describeMemory(empty)}`);
    record(
      `idle with a 1 MB document in the preview: ${describeMemory(withDocument)}; ${(withDocument.privateWorkingSetMegabytes - empty.privateWorkingSetMegabytes).toFixed(1)} MB over the empty app`,
    );

    expect(withDocument.elements).toBeGreaterThan(empty.elements);
  });
});
