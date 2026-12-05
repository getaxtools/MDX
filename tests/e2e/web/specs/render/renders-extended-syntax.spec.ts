import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('extended Markdown syntax', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['extended-syntax.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Extended syntax');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('renders alerts, definition lists, highlights, abbreviations and emoji', async () => {
    expect(await mainWindow.renderedTexts('.markdown-alert-title')).toEqual(['Tip', 'Caution']);
    expect(await mainWindow.renderedTexts('dl dt')).toEqual(['Markdown']);
    expect(await mainWindow.renderedTexts('mark')).toEqual(['highlighted words']);
    expect(await mainWindow.renderedTexts('sub')).toEqual(['2']);
    expect(await mainWindow.documentText()).toContain('Launch day 🚀');
    expect(await mainWindow.renderedElements('abbr[title="Hyper Text Markup Language"]').count()).toBe(1);
  });

  it('moves to the footnote when its reference is activated', async () => {
    await mainWindow.renderedElements('sup.footnote-ref a').first().press('Enter');

    await expect
      .poll(() => app.page.evaluate(() => document.activeElement?.closest('.footnotes') !== null))
      .toBe(true);
  });

  it('meets WCAG 2.2 AA with alerts and footnotes', async () => {
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
