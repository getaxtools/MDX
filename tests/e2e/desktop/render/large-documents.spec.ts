import { writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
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
/** The last part's own heading, found nowhere else in the document. */
const LAST_SECTION_TEXT = `Details of section ${String(LARGE_DOCUMENT_TEXT.match(/^## Section (\d+)$/gm)?.length ?? 0)}`;
const OPEN_WAIT_MS = 60_000;
/** How far the text being read may move when the document is reloaded around it. */
const READING_PLACE_TOLERANCE_PX = 30;
/** Where the heading being read sits below the top of the document area. */
const READING_TOP_PX = 120;
const READING_TOP_TOLERANCE_PX = 2;

describe('Large documents in the preview', () => {
  let workspace: TestWorkspace | undefined;
  let app: DesktopApp | undefined;

  afterEach(async () => {
    await app?.quit();
    app = undefined;
    workspace?.remove();
    workspace = undefined;
  });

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
    app = await DesktopApp.launch({ workspace, documentFileNames });
    return app;
  }

  /** The text of the first heading drawn in full, not in the light form of a placeholder. */
  async function firstDrawnHeading(): Promise<string> {
    return runningApp().browser.execute(
      () =>
        [...document.querySelectorAll('main article h2')].find(
          (element) => element.closest('[data-placeholder]') === null,
        )?.textContent ?? '',
    );
  }

  /** Whether a heading with this text is in the page and inside the visible part of the document area. */
  async function isHeadingOnScreen(text: string): Promise<boolean> {
    return runningApp().browser.execute((headingText: string) => {
      const area = document.querySelector('main.document-area')?.getBoundingClientRect();
      const heading = [...document.querySelectorAll('main article :is(h1, h2, h3, h4, h5, h6)')].find(
        (element) => element.textContent === headingText,
      );
      const box = heading?.getBoundingClientRect();
      return area !== undefined && box !== undefined && box.top >= area.top && box.bottom <= area.bottom;
    }, text);
  }

  /**
   * Scrolls the first drawn h2 at or below the top of the document area to the reading top, and
   * tells whether it was already there, so a wait repeats it until drawing nearby stops moving it.
   */
  async function isHeadingBroughtToReadingTop(): Promise<boolean> {
    return runningApp().browser.execute(
      (readingTop: number, tolerance: number) => {
        const area = document.querySelector('main.document-area');
        const areaTop = area?.getBoundingClientRect().top ?? 0;
        const heading = [...document.querySelectorAll('main article h2')].find(
          (element) =>
            element.closest('[data-placeholder]') === null && element.getBoundingClientRect().top >= areaTop,
        );
        if (!area || !heading) return false;
        const offset = heading.getBoundingClientRect().top - areaTop - readingTop;
        if (Math.abs(offset) <= tolerance) return true;
        area.scrollBy(0, offset);
        return false;
      },
      READING_TOP_PX,
      READING_TOP_TOLERANCE_PX,
    );
  }

  it('a 1 MB document handed to the running app opens at its first section', async () => {
    const { browser } = await launchWith([]);
    await new MainWindowPage(browser).emptyStateText();

    // Opened the way Explorer opens it in a running app.
    await DesktopApp.launchSecondInstance({
      workspace: runningWorkspace(),
      documentFileNames: [LARGE_DOCUMENT],
    });

    await browser.waitUntil(async () => (await firstDrawnHeading()) !== '', { timeout: OPEN_WAIT_MS });
    const firstHeading = await firstDrawnHeading();
    const scrollMs = await scrollUntilDrawnMilliseconds(browser, 1);
    recordLargeDocumentResult(`a 1 MB document: a scroll to the end drawn in ${scrollMs.toFixed(0)} ms`);

    expect(firstHeading).toBe('Section 1');
  });

  it('scrolling through a placeholder shows its section', async () => {
    const { browser } = await launchWith([LARGE_DOCUMENT]);
    await browser.$('main article h2').waitForExist({ timeout: OPEN_WAIT_MS });

    const middleMs = await scrollUntilDrawnMilliseconds(browser, 0.5);
    recordLargeDocumentResult(`a 1 MB document: a scroll to the middle drawn in ${middleMs.toFixed(0)} ms`);

    expect(await findAccessibilityViolations(browser)).toEqual([]);
  });

  it('find reaches a match near the end of a large document', async () => {
    const { browser } = await launchWith([LARGE_DOCUMENT]);
    await browser.$('main article h2').waitForExist({ timeout: OPEN_WAIT_MS });
    const mainWindow = new MainWindowPage(browser);

    await mainWindow.pressShortcut('Ctrl+F');
    const findBar = browser.$('[role="search"]');
    await findBar.$('input').waitForDisplayed();
    await findBar.$('input').setValue(LAST_SECTION_TEXT);
    await browser.waitUntil(async () => (await findBar.$('[role="status"]').getText()) === '1 of 1');

    await browser.waitUntil(() => isHeadingOnScreen(LAST_SECTION_TEXT));
    expect(await findAccessibilityViolations(browser)).toEqual([]);
  });

  it('live reload of a large document keeps the reading place', async () => {
    const { browser } = await launchWith([LARGE_DOCUMENT]);
    await browser.$('main article h2').waitForExist({ timeout: OPEN_WAIT_MS });
    await scrollUntilDrawnMilliseconds(browser, 0.5);
    // The generated sections are about a screen apart, so the next heading may start below the screen.
    await browser.waitUntil(() => isHeadingBroughtToReadingTop());
    const headingInView = () =>
      browser.execute(() => {
        const areaTop = document.querySelector('main.document-area')?.getBoundingClientRect().top ?? 0;
        const heading = [...document.querySelectorAll('main article h2')].find(
          (element) =>
            element.closest('[data-placeholder]') === null && element.getBoundingClientRect().top >= areaTop,
        );
        return {
          text: heading?.textContent ?? '',
          top: (heading?.getBoundingClientRect().top ?? 0) - areaTop,
        };
      });
    const before = await headingInView();

    writeFileSync(
      runningWorkspace().documentPath(LARGE_DOCUMENT),
      LARGE_DOCUMENT_TEXT.replace(`## ${before.text}\n`, `## ${before.text} changed\n`),
    );
    await browser.waitUntil(() => isHeadingOnScreen(`${before.text} changed`), { timeout: OPEN_WAIT_MS });
    const after = await headingInView();

    expect(after.text).toBe(`${before.text} changed`);
    expect(Math.abs(after.top - before.top)).toBeLessThan(READING_PLACE_TOLERANCE_PX);
  });

  it('heading navigation reaches every heading', async () => {
    const { browser } = await launchWith([LARGE_DOCUMENT]);
    await browser.$('main article h2').waitForExist({ timeout: OPEN_WAIT_MS });

    // What a screen reader moves through by heading: every heading not hidden from assistive technology.
    const headings = await browser.execute(
      () =>
        [...document.querySelectorAll('main article :is(h1, h2, h3, h4, h5, h6)')].filter(
          (heading) => heading.closest('[aria-hidden="true"]') === null,
        ).length,
    );

    expect(headings).toBe((LARGE_DOCUMENT_TEXT.match(/^#{2,3} /gm) ?? []).length);
  });
});
