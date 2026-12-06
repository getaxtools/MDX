import { appendFileSync, mkdirSync } from 'node:fs';

const RESULTS_FOLDER = 'C:/mdx-build/large-documents';
const SCROLL_DRAW_WAIT_MS = 5000;

/** Kept outside the repository: the numbers go into the task notes by hand. */
export function recordLargeDocumentResult(line: string): void {
  mkdirSync(RESULTS_FOLDER, { recursive: true });
  appendFileSync(`${RESULTS_FOLDER}/large-documents.txt`, `${new Date().toISOString()} ${line}\n`);
}

/**
 * Scrolls the document to a point between its start (0) and its end (1) and gives the time until
 * the text there is drawn: the middle of the screen shows the document, not a placeholder.
 */
export async function scrollUntilDrawnMilliseconds(
  browser: WebdriverIO.Browser,
  fraction: number,
): Promise<number> {
  return browser.execute(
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
          const isPlaceholder = shown?.closest('[data-placeholder]') ?? shown?.matches('.document-sections');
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
