import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const ACCENTED_TEXT = /[áéíóú]/;

describe('display language', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  async function launchIn(displayLanguage: string): Promise<void> {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'], displayLanguage });
    await new WebMainWindowPage(app.page).waitForDocumentHeading('Getting started');
  }

  it('shows every part of the window in the pseudo-language chosen in Settings', async () => {
    await launchIn('en-XA');

    const page = await app.page.evaluate(() => ({
      language: document.documentElement.lang,
      toolbar: document.querySelector('[role="toolbar"]')?.textContent ?? '',
      statusBar: document.querySelector('footer')?.textContent ?? '',
    }));

    expect(page.language).toBe('en-XA');
    expect(page.toolbar).toMatch(ACCENTED_TEXT);
    expect(page.statusBar).toMatch(ACCENTED_TEXT);
  });

  it('mirrors the window for a right-to-left language and stays accessible', async () => {
    await launchIn('ar-XB');

    const layout = await app.page.evaluate(() => {
      const explorer = document.querySelector('nav[data-focus-region]')?.getBoundingClientRect();
      const documentArea = document.querySelector('main')?.getBoundingClientRect();
      return {
        direction: document.documentElement.dir,
        isExplorerOnTheRight: (explorer?.left ?? 0) > (documentArea?.left ?? 0),
      };
    });

    expect(layout).toEqual({ direction: 'rtl', isExplorerOnTheRight: true });
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
