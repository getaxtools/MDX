import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { WebApp, type WebLaunchOptions } from '../../support/WebApp';

describe('the Explorer folder tree', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  async function launch(options: WebLaunchOptions): Promise<void> {
    app = await WebApp.launch({ showsDocumentsFolder: true, ...options });
    mainWindow = new WebMainWindowPage(app.page);
  }

  afterEach(async () => {
    await app.quit();
  });

  it('moves through the tree with the arrow keys and opens a document with Enter', async () => {
    await launch({});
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
    await launch({ documentFileNames: ['math.md'] });

    await mainWindow.waitForSelectedExplorerEntry('math.md');
  });

  it('fills the active document with the system highlight in a contrast theme', async () => {
    await launch({ documentFileNames: ['math.md'], forcedColors: 'active' });
    await mainWindow.waitForSelectedExplorerEntry('math.md');

    await waitForSystemHighlightFill(mainWindow.selectedExplorerEntry('math.md'));

    const colours = await mainWindow.selectedExplorerEntry('math.md').evaluate((entry) => {
      const icon = entry.querySelector('svg');
      if (!icon) throw new Error('the selected Explorer entry has no icon');
      const swatch = document.createElement('div');
      swatch.style.color = 'HighlightText';
      document.body.append(swatch);
      const highlightText = getComputedStyle(swatch).color;
      swatch.remove();
      return { icon: getComputedStyle(icon).color, highlightText };
    });
    expect(colours.icon).toBe(colours.highlightText);
  });
});
