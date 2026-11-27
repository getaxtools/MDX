import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { DevTools, devToolsBrowserArguments, freeDevToolsPort } from '../../support/DevTools';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('view options', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace, documentFileNames: ['getting-started.md'] });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.documentHeading();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('zooms the document with Ctrl+= and resets it with Ctrl+0', async () => {
    await mainWindow.pressShortcut('Ctrl+=');
    await mainWindow.waitForStatusBarText('110%');

    await mainWindow.pressShortcut('Ctrl+0');

    await mainWindow.waitForStatusBarText('100%');
  });

  it('shows the word count, encoding and line endings in the status bar', async () => {
    const statusBar = await mainWindow.statusBarText();

    expect(statusBar).toMatch(/\d+ words/);
    expect(statusBar).toContain('UTF-8');
    expect(statusBar).toMatch(/LF|CRLF/);
  });

  it('finds text in the document with Ctrl+F', async () => {
    await mainWindow.pressShortcut('Ctrl+F');
    const searchBox = app.browser.$('[role="search"] input');
    await searchBox.waitForDisplayed();

    await searchBox.setValue('document');

    await app.browser.waitUntil(async () =>
      /^1 of [1-9]/.test(await app.browser.$('[role="search"] [role="status"]').getText()),
    );
  });

  it('narrows find to the exact case with Match Case', async () => {
    await mainWindow.pressShortcut('Ctrl+F');
    const findBar = app.browser.$('[role="search"]');
    await findBar.$('input').waitForDisplayed();
    await findBar.$('input').setValue('getting started');
    await app.browser.waitUntil(async () => /^1 of [1-9]/.test(await findBar.$('[role="status"]').getText()));

    await findBar.$('button[aria-pressed]').click();

    await app.browser.waitUntil(async () => (await findBar.$('[role="status"]').getText()) === 'No matches');
  });

  it('fills a pressed find option with the system highlight in a contrast theme', async () => {
    await app.quit();
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: ['getting-started.md'],
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const devTools = await DevTools.connect(port);
    try {
      mainWindow = new MainWindowPage(app.browser);
      await mainWindow.documentHeading();
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      await mainWindow.pressShortcut('Ctrl+F');
      const findBar = app.browser.$('[role="search"]');
      await findBar.$('input').waitForDisplayed();
      await findBar.$('button[aria-pressed]').click();
      await findBar.$('button[aria-pressed="true"]').waitForExist();

      const fills = await app.browser.execute(() => {
        const pressedOption = document.querySelector('[role="search"] button[aria-pressed="true"]');
        if (!pressedOption) throw new Error('no find option is pressed');
        const highlightSwatch = document.createElement('div');
        highlightSwatch.style.backgroundColor = 'Highlight';
        document.body.append(highlightSwatch);
        const highlight = getComputedStyle(highlightSwatch).backgroundColor;
        highlightSwatch.remove();
        return { pressedOption: getComputedStyle(pressedOption).backgroundColor, highlight };
      });
      expect(fills.pressedOption).toBe(fills.highlight);
    } finally {
      devTools.close();
    }
  });

  it('fills the pressed activity bar button with the system highlight in a contrast theme', async () => {
    await app.quit();
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: ['getting-started.md'],
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const devTools = await DevTools.connect(port);
    try {
      mainWindow = new MainWindowPage(app.browser);
      await mainWindow.documentHeading();
      await app.browser.$('nav[aria-label="Panels"] > button[aria-pressed="true"]').waitForExist();

      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      const highlight = await app.browser.execute(() => {
        const highlightSwatch = document.createElement('div');
        highlightSwatch.style.backgroundColor = 'Highlight';
        document.body.append(highlightSwatch);
        const systemHighlight = getComputedStyle(highlightSwatch).backgroundColor;
        highlightSwatch.remove();
        return systemHighlight;
      });
      const pressedButtonFill = () =>
        app.browser.execute(() => {
          const pressedButton = document.querySelector(
            'nav[aria-label="Panels"] > button[aria-pressed="true"]',
          );
          if (!pressedButton) throw new Error('no activity bar button is pressed');
          return getComputedStyle(pressedButton).backgroundColor;
        });

      await expect.poll(pressedButtonFill).toBe(highlight);
    } finally {
      devTools.close();
    }
  });

  it('moves focus from the activity bar to the Explorer, the tabs and the document with F6', async () => {
    const focusedRegion = () =>
      app.browser.execute(() => {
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
    expect(await app.browser.execute(() => document.activeElement?.tagName)).toBe('MAIN');
    await mainWindow.pressShortcut('Shift+F6');

    expect(await focusedRegion()).toBe('tablist');
  });

  it('shows the Markdown source with Ctrl+U and goes back to the preview', async () => {
    await mainWindow.pressShortcut('Ctrl+U');
    await app.browser.$('main pre.source-view').waitForDisplayed();
    expect(await app.browser.$('main pre.source-view').getText()).toContain('# Getting started');

    await mainWindow.pressShortcut('Ctrl+U');

    await mainWindow.documentHeading();
  });

  it('switches to the dark theme from the command palette', async () => {
    await mainWindow.searchInCommandPalette('>theme dark');
    await mainWindow.waitForCommandPaletteOption('Theme: Dark');
    await mainWindow.pressShortcut('Enter');

    await app.browser.waitUntil(async () =>
      app.browser.execute(() => document.documentElement.dataset.theme === 'dark'),
    );
  });

  it('sets the Book typography from the command palette', async () => {
    await mainWindow.searchInCommandPalette('>typography book');
    await mainWindow.waitForCommandPaletteOption('Typography: Book');
    await mainWindow.pressShortcut('Enter');

    await app.browser.waitUntil(async () =>
      app.browser.execute(
        () => document.querySelector<HTMLElement>('main article')?.dataset.typography === 'book',
      ),
    );
  });

  it('changes the reading width from the command palette', async () => {
    await mainWindow.searchInCommandPalette('>reading width full');
    await mainWindow.waitForCommandPaletteOption('Reading Width: Full Width');
    await mainWindow.pressShortcut('Enter');

    await app.browser.waitUntil(async () =>
      app.browser.execute(
        () => document.querySelector('main')?.style.getPropertyValue('--reading-measure') === 'none',
      ),
    );
  });
});
