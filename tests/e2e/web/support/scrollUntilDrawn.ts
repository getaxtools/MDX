import type { Page } from 'playwright-core';

const SCROLL_DRAW_WAIT_MS = 5000;

/**
 * Scrolls the document to a point between its start (0) and its end (1) and waits until the text
 * there is drawn: the middle of the screen shows the document, not a placeholder.
 */
export async function scrollUntilDrawn(page: Page, fraction: number): Promise<void> {
  await page.evaluate(
    ([scrolledFraction, waitMs]: readonly [number, number]) =>
      new Promise<void>((resolve, reject) => {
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
          const isPlaceholder = shown?.closest('[data-placeholder]') ?? shown?.matches('.document-sections');
          return shown?.closest('article') !== null && !isPlaceholder;
        };
        const check = () => {
          if (isDrawn()) resolve();
          else if (performance.now() - startedAt > waitMs)
            reject(new Error('The scrolled-to text was never drawn'));
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }),
    [fraction, SCROLL_DRAW_WAIT_MS] as const,
  );
}
