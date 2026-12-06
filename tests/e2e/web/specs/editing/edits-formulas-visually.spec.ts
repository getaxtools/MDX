import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'visual.md';
const EQUATION_DIALOG = '[role="dialog"][aria-labelledby="equation-dialog-title"]';

describe('the Visual tab', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Visual\n\nArea is ' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Visual');
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+End');
  });

  afterEach(async () => {
    await app.quit();
  });

  async function openVisualTab(): Promise<void> {
    await mainWindow.pressShortcut('Alt+=');
    await app.page.locator(EQUATION_DIALOG).waitFor();
    await mainWindow.typeInFocusedField('x^2');
    await app.page.locator('button[aria-controls="equation-panel-visual"]').click();
    await app.page.locator('#equation-panel-visual math-field').waitFor();
    await app.page.waitForFunction(() => document.activeElement?.localName === 'math-field');
  }

  it('editing in the Visual tab makes no request', async () => {
    await openVisualTab();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.typeInFocusedField('+1');
    const texSource = () =>
      app.page.evaluate(
        () => document.querySelector('[role="textbox"][aria-label="TeX source"]')?.textContent ?? '',
      );
    await expect.poll(texSource).toContain('+1');
    const source = await texSource();
    await app.page.locator(`${EQUATION_DIALOG} button.primary`).click();
    await app.page.locator(EQUATION_DIALOG).waitFor({ state: 'detached' });
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);

    expect(await app.documentText(DOCUMENT)).toBe(`# Visual\n\nArea is $${source}$`);
    expect(app.loadedUrlsOutsideTheApp()).toEqual([]);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('draws with the KaTeX fonts the app ships and keeps the dialog keys', async () => {
    await openVisualTab();
    const fonts = await app.page.evaluate(() => ({
      isMainFontReady: document.fonts.check('16px KaTeX_Main'),
      hasMissingFonts: document.body.classList.contains('ML__fonts-did-not-load'),
    }));
    const fontAddresses = app.loadedUrls().filter((address) => address.endsWith('.woff2'));

    await mainWindow.pressShortcut('Escape');

    await app.page.locator(EQUATION_DIALOG).waitFor({ state: 'detached' });
    expect(fonts.isMainFontReady).toBe(true);
    expect(fonts.hasMissingFonts).toBe(false);
    expect(fontAddresses.length).toBeGreaterThan(0);
    expect(
      fontAddresses.every((address) => /\/assets\/KaTeX_[A-Za-z0-9-]+-[\w-]+\.woff2$/.test(address)),
    ).toBe(true);
  });
});
