import { setTimeout } from 'node:timers/promises';
import type { Page } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { largeDocument } from '../../../support/largeDocuments';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { scrollUntilDrawn } from '../../support/scrollUntilDrawn';
import { WebApp } from '../../support/WebApp';

const LARGE_DOCUMENT = 'one-megabyte.md';
const LARGE_DOCUMENT_BYTES = 1_000_000;
/** Made once, so that opening times do not include writing the document. */
const LARGE_DOCUMENT_TEXT = largeDocument(LARGE_DOCUMENT_BYTES);
const OPEN_WAIT_MS = 60_000;
const LARGE_DOCUMENT_TIMEOUT_MS = 120_000;
/** How far the text being read may move when the document is reloaded around it. */
const READING_PLACE_TOLERANCE_PX = 30;
/** Two readings this far apart and alike mean the sections around the heading are measured. */
const SETTLE_SAMPLE_GAP_MS = 150;
/** A position that never repeats is a failure to report, not a reason to wait out the test. */
const SETTLE_TIMEOUT_MS = 20_000;
/**
 * The view reports the reading place a moment after scrolling stops, and a reload restores the
 * place last reported, so a reload sooner than this would restore where the reader was before.
 */
const READING_PLACE_REPORT_MS = 500;
/** Where the heading being read sits below the top of the document area. */
const READING_TOP_PX = 120;
const READING_TOP_TOLERANCE_PX = 2;

/** Whether a heading with this text is in the page and inside the visible part of the document area. */
async function isHeadingOnScreen(page: Page, text: string): Promise<boolean> {
  return page.evaluate((headingText: string) => {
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
async function isHeadingBroughtToReadingTop(page: Page): Promise<boolean> {
  return page.evaluate(
    ([readingTop, tolerance]: readonly [number, number]) => {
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
    [READING_TOP_PX, READING_TOP_TOLERANCE_PX] as const,
  );
}

/**
 * The reading place is kept by source line, and a line sits at a pixel that moves while the
 * sections around it are still being measured. Waiting for a repeated position reads the place
 * the reader ends up at rather than one the layout is still on its way through.
 */
async function settledHeadingBelowTop(page: Page): Promise<{ readonly text: string; readonly top: number }> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  let previous = await firstDrawnHeadingBelowTop(page);
  while (Date.now() < deadline) {
    await setTimeout(SETTLE_SAMPLE_GAP_MS);
    const current = await firstDrawnHeadingBelowTop(page);
    // Two readings that found no heading at all also agree, and that is not a settled position.
    if (current.text !== '' && current.text === previous.text && current.top === previous.top) return current;
    previous = current;
  }
  throw new Error(`The heading below the top kept moving for ${String(SETTLE_TIMEOUT_MS)} ms`);
}

async function firstDrawnHeadingBelowTop(
  page: Page,
): Promise<{ readonly text: string; readonly top: number }> {
  return page.evaluate(() => {
    const areaTop = document.querySelector('main.document-area')?.getBoundingClientRect().top ?? 0;
    const heading = [...document.querySelectorAll('main article h2')].find(
      (element) =>
        element.closest('[data-placeholder]') === null && element.getBoundingClientRect().top >= areaTop,
    );
    return { text: heading?.textContent ?? '', top: (heading?.getBoundingClientRect().top ?? 0) - areaTop };
  });
}

describe('Large documents in the preview', () => {
  let app: WebApp;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [LARGE_DOCUMENT]: LARGE_DOCUMENT_TEXT } });
    await app.page.locator('main article h2').first().waitFor({ state: 'attached', timeout: OPEN_WAIT_MS });
  }, LARGE_DOCUMENT_TIMEOUT_MS);

  afterEach(async () => {
    await app.quit();
  });

  it(
    'scrolling through a placeholder shows its section',
    async () => {
      await scrollUntilDrawn(app.page, 0.5);

      expect(await findAccessibilityViolations(app.page)).toEqual([]);
    },
    LARGE_DOCUMENT_TIMEOUT_MS,
  );

  it(
    'live reload of a large document keeps the reading place',
    async () => {
      await scrollUntilDrawn(app.page, 0.5);
      // The generated sections are about a screen apart, so the next heading may start below the screen.
      await expect.poll(() => isHeadingBroughtToReadingTop(app.page), { timeout: OPEN_WAIT_MS }).toBe(true);
      const before = await settledHeadingBelowTop(app.page);
      await setTimeout(READING_PLACE_REPORT_MS);

      await app.writeDocument(
        LARGE_DOCUMENT,
        LARGE_DOCUMENT_TEXT.replace(`## ${before.text}\n`, `## ${before.text} changed\n`),
      );
      await app.reportChange(LARGE_DOCUMENT);
      await expect
        .poll(() => isHeadingOnScreen(app.page, `${before.text} changed`), { timeout: OPEN_WAIT_MS })
        .toBe(true);
      const after = await settledHeadingBelowTop(app.page);

      expect(after.text).toBe(`${before.text} changed`);
      expect(Math.abs(after.top - before.top)).toBeLessThan(READING_PLACE_TOLERANCE_PX);
    },
    LARGE_DOCUMENT_TIMEOUT_MS,
  );

  it(
    'heading navigation reaches every heading',
    async () => {
      // What a screen reader moves through by heading: every heading not hidden from assistive technology.
      const headings = await app.page.evaluate(
        () =>
          [...document.querySelectorAll('main article :is(h1, h2, h3, h4, h5, h6)')].filter(
            (heading) => heading.closest('[aria-hidden="true"]') === null,
          ).length,
      );

      expect(headings).toBe((LARGE_DOCUMENT_TEXT.match(/^#{2,3} /gm) ?? []).length);
    },
    LARGE_DOCUMENT_TIMEOUT_MS,
  );
});
