import type { Locator } from 'playwright-core';
import { expect } from 'vitest';

const HIGHLIGHT_FILL = 'the system highlight';

/** Waits until an element is filled with the highlight colour of a contrast theme. */
export async function waitForSystemHighlightFill(element: Locator): Promise<void> {
  await expect.poll(() => describedFill(element)).toBe(HIGHLIGHT_FILL);
}

// Any other fill reads as the two colours, so a failure shows them.
async function describedFill(element: Locator): Promise<string> {
  const { fill, highlight } = await element.evaluate((target) => {
    const swatch = document.createElement('div');
    swatch.style.backgroundColor = 'Highlight';
    document.body.append(swatch);
    const systemHighlight = getComputedStyle(swatch).backgroundColor;
    swatch.remove();
    return { fill: getComputedStyle(target).backgroundColor, highlight: systemHighlight };
  });
  return fill === highlight ? HIGHLIGHT_FILL : `${fill}, not ${highlight}`;
}
