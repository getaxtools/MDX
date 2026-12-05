import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const THREE_DOCUMENTS = ['getting-started.md', 'release-notes.md', 'gfm-showcase.md'];

describe('tab keyboard shortcuts', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: THREE_DOCUMENTS });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(THREE_DOCUMENTS);
    await mainWindow.waitForActiveTab('gfm-showcase.md');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('moves to the next tab with Ctrl+Tab, wrapping to the first', async () => {
    await mainWindow.pressShortcut('Ctrl+Tab');

    await mainWindow.waitForActiveTab('getting-started.md');
  });

  it('moves to the previous tab with Ctrl+Shift+Tab', async () => {
    await mainWindow.pressShortcut('Ctrl+Shift+Tab');

    await mainWindow.waitForActiveTab('release-notes.md');
  });

  it('jumps to a tab by number with Ctrl+1', async () => {
    await mainWindow.pressShortcut('Ctrl+1');

    await mainWindow.waitForActiveTab('getting-started.md');
  });

  it('closes the active tab with Ctrl+W and reopens it with Ctrl+Shift+T', async () => {
    await mainWindow.pressShortcut('Ctrl+W');
    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);

    await mainWindow.pressShortcut('Ctrl+Shift+T');

    await mainWindow.waitForTabs(THREE_DOCUMENTS);
    expect(await mainWindow.activeTabName()).toBe('gfm-showcase.md');
  });

  it('closes a tab with its close button', async () => {
    await mainWindow.closeTab('release-notes.md');

    await mainWindow.waitForTabs(['getting-started.md', 'gfm-showcase.md']);
  });
});
