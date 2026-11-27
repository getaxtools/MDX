import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { DevTools, devToolsBrowserArguments, freeDevToolsPort } from '../../support/DevTools';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('the Explorer folder tree', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;

  beforeEach(() => {
    workspace = TestWorkspace.create();
    workspace.saveDocumentsFolder({ inExplorer: true });
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('moves through the tree with the arrow keys and opens a document with Enter', async () => {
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
    await mainWindow.focusExplorerFolder('documents');

    await mainWindow.pressShortcut('ArrowDown');
    await mainWindow.pressShortcut('ArrowDown');
    await mainWindow.pressShortcut('ArrowDown');
    expect(await mainWindow.focusedTreeItemName()).toBe('gfm-showcase.md');
    await mainWindow.pressShortcut('Enter');

    await mainWindow.waitForActiveTab('gfm-showcase.md');
  });

  it('highlights the active document in the folder that holds it', async () => {
    app = await DesktopApp.launch({ workspace, documentFileNames: ['math.md'] });
    const mainWindow = new MainWindowPage(app.browser);

    await mainWindow.waitForSelectedExplorerEntry('math.md');
  });

  it('fills the active document with the system highlight in a contrast theme', async () => {
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: ['math.md'],
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const mainWindow = new MainWindowPage(app.browser);
    const devTools = await DevTools.connect(port);
    try {
      await mainWindow.waitForSelectedExplorerEntry('math.md');
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      const systemColours = await app.browser.execute(() => {
        const swatch = document.createElement('div');
        swatch.style.backgroundColor = 'Highlight';
        swatch.style.color = 'HighlightText';
        document.body.append(swatch);
        const { backgroundColor, color } = getComputedStyle(swatch);
        swatch.remove();
        return { highlight: backgroundColor, highlightText: color };
      });
      const selectedEntryFill = () =>
        app.browser.execute(() => {
          const selectedEntry = document.querySelector('[role="treeitem"][aria-selected="true"]');
          if (!selectedEntry) throw new Error('no Explorer entry is selected');
          return getComputedStyle(selectedEntry).backgroundColor;
        });

      await expect.poll(selectedEntryFill).toBe(systemColours.highlight);
      const iconColour = await app.browser.execute(() => {
        const icon = document.querySelector('[role="treeitem"][aria-selected="true"] svg');
        if (!icon) throw new Error('the selected Explorer entry has no icon');
        return getComputedStyle(icon).color;
      });
      expect(iconColour).toBe(systemColours.highlightText);
    } finally {
      devTools.close();
    }
  });
});
