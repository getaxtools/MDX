import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { WebApp } from '../../support/WebApp';

describe('view options', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Getting started');
  });

  afterEach(async () => {
    await app.quit();
  });

  function shownTheme(): Promise<string | undefined> {
    return app.page.evaluate(() => document.documentElement.dataset.theme);
  }

  it('zooms the document with Ctrl+= and resets it with Ctrl+0', async () => {
    await mainWindow.pressShortcut('Ctrl+=');
    await mainWindow.waitForStatusBarText('110%');

    await mainWindow.pressShortcut('Ctrl+0');

    await mainWindow.waitForStatusBarText('100%');
  });

  it('shows the word count, encoding and line endings in the status bar', async () => {
    const statusBar = await mainWindow.statusBar().innerText();

    expect(statusBar).toMatch(/\d+ words/);
    expect(statusBar).toContain('UTF-8');
    expect(statusBar).toMatch(/LF|CRLF/);
  });

  it('finds text in the document with Ctrl+F', async () => {
    await mainWindow.pressShortcut('Ctrl+F');
    const findBar = app.page.getByRole('search');

    await findBar.locator('input').fill('document');

    await expect.poll(() => findBar.getByRole('status').innerText()).toMatch(/^1 of [1-9]/);
  });

  it('narrows find to the exact case with Match Case', async () => {
    await mainWindow.pressShortcut('Ctrl+F');
    const findBar = app.page.getByRole('search');
    await findBar.locator('input').fill('getting started');
    await expect.poll(() => findBar.getByRole('status').innerText()).toMatch(/^1 of [1-9]/);

    await findBar.locator('button[aria-pressed]').first().click();

    await expect.poll(() => findBar.getByRole('status').innerText()).toBe('No matches');
  });

  it('fills a pressed find option with the system highlight in a contrast theme', async () => {
    await app.page.emulateMedia({ forcedColors: 'active' });
    await mainWindow.pressShortcut('Ctrl+F');
    const findBar = app.page.getByRole('search');

    await findBar.locator('button[aria-pressed]').first().click();

    await waitForSystemHighlightFill(findBar.locator('button[aria-pressed="true"]'));
  });

  it('fills the pressed activity bar button with the system highlight in a contrast theme', async () => {
    const pressedButton = app.page.locator('nav[aria-label="Panels"] > button[aria-pressed="true"]');
    await pressedButton.waitFor();

    await app.page.emulateMedia({ forcedColors: 'active' });

    await waitForSystemHighlightFill(pressedButton);
  });

  it('moves focus from the activity bar to the Explorer, the tabs and the document with F6', async () => {
    const focusedRegion = () =>
      app.page.evaluate(() => {
        const region = document.activeElement?.closest('[role="tablist"], [data-focus-region]');
        return region?.getAttribute('role') ?? region?.getAttribute('aria-label') ?? '';
      });

    await mainWindow.pressShortcut('F6');
    expect(await focusedRegion()).toBe('Panels');
    await mainWindow.pressShortcut('F6');
    expect(await focusedRegion()).toBe('Explorer');
    await mainWindow.pressShortcut('F6');
    expect(await focusedRegion()).toBe('tablist');
    await mainWindow.pressShortcut('F6');
    expect(await app.page.evaluate(() => document.activeElement?.tagName)).toBe('MAIN');
    await mainWindow.pressShortcut('Shift+F6');

    expect(await focusedRegion()).toBe('tablist');
  });

  it('shows the Markdown source with Ctrl+U and goes back to the preview', async () => {
    await mainWindow.pressShortcut('Ctrl+U');
    const source = app.page.locator('main pre.source-view');
    await source.waitFor();
    expect(await source.innerText()).toContain('# Getting started');

    await mainWindow.pressShortcut('Ctrl+U');

    await mainWindow.waitForDocumentHeading('Getting started');
  });

  it('switches to the dark theme from the command palette', async () => {
    await mainWindow.runCommandFromPalette('Theme: Dark', 'theme dark');

    await expect.poll(shownTheme).toBe('dark');
  });

  it('sets the Book typography from the command palette', async () => {
    await mainWindow.runCommandFromPalette('Typography: Book', 'typography book');

    await expect.poll(() => app.page.locator('main article').getAttribute('data-typography')).toBe('book');
  });

  it('changes the reading width from the command palette', async () => {
    await mainWindow.runCommandFromPalette('Reading Width: Full Width', 'reading width full');

    await expect
      .poll(() =>
        app.page.evaluate(() => document.querySelector('main')?.style.getPropertyValue('--reading-measure')),
      )
      .toBe('none');
  });
});
