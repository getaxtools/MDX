import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { DevTools, devToolsBrowserArguments, freeDevToolsPort } from '../../support/DevTools';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('the command palette', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;

  beforeEach(() => {
    workspace = TestWorkspace.create();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('finds a document in an opened folder by name and opens it', async () => {
    workspace.saveDocumentsFolder({ inExplorer: true });
    app = await DesktopApp.launch({ workspace });
    const mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForExplorerFolderEntries('documents', [
      'extended-syntax.md',
      'getting-started.md',
      'gfm-showcase.md',
      'math.md',
      'README.md',
      'release-notes.md',
      'script-in-document.md',
    ]);

    await mainWindow.searchInCommandPalette('relnot');
    await mainWindow.waitForCommandPaletteOption('release-notes.md');
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
    await mainWindow.pressShortcut('Enter');

    await mainWindow.waitForActiveTab('release-notes.md');
  });

  it('runs a command typed after >', async () => {
    app = await DesktopApp.launch({ workspace, documentFileNames: ['README.md'] });
    const mainWindow = new MainWindowPage(app.browser);
    await mainWindow.documentHeading();

    await mainWindow.searchInCommandPalette('>explorer');
    await mainWindow.waitForCommandPaletteOption('Explorer');
    await mainWindow.pressShortcut('Enter');

    await app.browser.waitUntil(async () => !(await mainWindow.isExplorerVisible()));
  });

  it('keeps the matched letters of the chosen command readable in the dark theme', async () => {
    app = await DesktopApp.launch({ workspace, documentFileNames: ['README.md'] });
    const mainWindow = new MainWindowPage(app.browser);
    await mainWindow.documentHeading();
    await mainWindow.searchInCommandPalette('>theme dark');
    await mainWindow.waitForCommandPaletteOption('Theme: Dark');
    await mainWindow.pressShortcut('Enter');
    await app.browser.waitUntil(async () =>
      app.browser.execute(() => document.documentElement.dataset.theme === 'dark'),
    );

    await mainWindow.searchInCommandPalette('>explorer');
    await mainWindow.waitForCommandPaletteOption('Explorer');

    expect(await app.browser.$('li[role="option"][aria-selected="true"] mark').isExisting()).toBe(true);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('fills the chosen command with the system highlight in a contrast theme', async () => {
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: ['README.md'],
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const devTools = await DevTools.connect(port);
    try {
      const mainWindow = new MainWindowPage(app.browser);
      await mainWindow.documentHeading();
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      await mainWindow.searchInCommandPalette('>explorer');
      await mainWindow.waitForCommandPaletteOption('Explorer');

      const fills = await app.browser.execute(() => {
        const chosenRow = document.querySelector('li[role="option"][aria-selected="true"]');
        if (!chosenRow) throw new Error('no command is chosen');
        const highlightSwatch = document.createElement('div');
        highlightSwatch.style.backgroundColor = 'Highlight';
        document.body.append(highlightSwatch);
        const highlight = getComputedStyle(highlightSwatch).backgroundColor;
        highlightSwatch.remove();
        return { chosenRow: getComputedStyle(chosenRow).backgroundColor, highlight };
      });
      expect(fills.chosenRow).toBe(fills.highlight);
    } finally {
      devTools.close();
    }
  });
});
