import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { DevTools, devToolsBrowserArguments, freeDevToolsPort } from '../../support/DevTools';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('Find in Folders', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    workspace.saveDocumentsFolder({ inExplorer: true });
    app = await DesktopApp.launch({ workspace });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.emptyStateText();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('finds text in the opened folder and opens the document at the match', async () => {
    await mainWindow.pressShortcut('Ctrl+Shift+F');
    const searchBox = app.browser.$('input[type="search"][aria-label="Search in folders"]');
    await searchBox.waitForDisplayed();
    await searchBox.setValue('Release notes');
    await mainWindow.pressShortcut('Enter');

    const match = app.browser.$('button.match*=Release notes');
    await match.waitForDisplayed();
    await match.click();

    await mainWindow.waitForActiveTab('release-notes.md');
    await app.browser.waitUntil(async () =>
      /^1 of \d+$/.test(await app.browser.$('[role="search"] [role="status"]').getText()),
    );
    expect(await app.browser.$('[role="search"] input').getValue()).toBe('Release notes');
  });

  it('meets WCAG 2.2 AA with results shown', async () => {
    await mainWindow.pressShortcut('Ctrl+Shift+F');
    const searchBox = app.browser.$('input[type="search"][aria-label="Search in folders"]');
    await searchBox.waitForDisplayed();
    await searchBox.setValue('the');
    await mainWindow.pressShortcut('Enter');
    await app.browser.$('button.match').waitForDisplayed();

    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('fills a pressed search option with the system highlight in a contrast theme', async () => {
    await app.quit();
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const devTools = await DevTools.connect(port);
    try {
      mainWindow = new MainWindowPage(app.browser);
      await mainWindow.emptyStateText();
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      await mainWindow.pressShortcut('Ctrl+Shift+F');
      const panel = app.browser.$('section[aria-labelledby="folder-search-heading"]');
      await panel.$('input[type="search"][aria-label="Search in folders"]').waitForDisplayed();
      await panel.$('button[aria-label="Match Case"]').click();
      await panel.$('button[aria-label="Match Case"][aria-pressed="true"]').waitForExist();

      const fills = await app.browser.execute(() => {
        const pressedOption = document.querySelector(
          'section[aria-labelledby="folder-search-heading"] button[aria-pressed="true"]',
        );
        if (!pressedOption) throw new Error('no search option is pressed');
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
});
