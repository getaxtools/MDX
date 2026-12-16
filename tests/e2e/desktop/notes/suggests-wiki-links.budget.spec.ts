import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MainWindowPage } from '../../pages/MainWindowPage';
import type { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';
import { openInboxNoteForEditing, SUGGESTIONS, suggestionLabels } from '../../support/WikiLinkSuggestions';

/** How soon suggestions must show after typing, once the index is built. */
const SUGGESTION_BUDGET_MS = 100;

describe('wiki-link suggestions while editing a note, within budget', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    ({ app, mainWindow } = await openInboxNoteForEditing(workspace));
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  /** Types at the end of the note and measures in the page how long the first suggestion takes to show. */
  async function typeAndTimeSuggestions(text: string): Promise<number> {
    await mainWindow.typeAtEndOfDocument('');
    return app.browser.execute(
      (typed: string, selector: string) =>
        new Promise<number>((resolve) => {
          const started = performance.now();
          const observer = new MutationObserver(() => {
            if (!document.querySelector(selector)) return;
            observer.disconnect();
            resolve(performance.now() - started);
          });
          observer.observe(document.body, { childList: true, subtree: true });
          // eslint-disable-next-line @typescript-eslint/no-deprecated -- still the only way to insert text as an input method does
          document.execCommand('insertText', false, typed);
        }),
      text,
      SUGGESTIONS,
    );
  }

  it('suggestions appear within 100 ms', async () => {
    const shownAfterMs = await typeAndTimeSuggestions('[[pl');

    expect(await suggestionLabels(app)).toEqual(['Plan', 'Planning']);
    expect(shownAfterMs).toBeLessThan(SUGGESTION_BUDGET_MS);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });
});
