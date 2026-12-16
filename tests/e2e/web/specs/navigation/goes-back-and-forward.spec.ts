import { afterEach, beforeEach, describe, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

describe('going back and forward between documents', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md', 'release-notes.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);
    await mainWindow.waitForActiveTab('release-notes.md');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('returns to the previous document with Alt+Left and comes back with Alt+Right', async () => {
    await mainWindow.pressShortcut('Alt+ArrowLeft');
    await mainWindow.waitForActiveTab('getting-started.md');

    await mainWindow.pressShortcut('Alt+ArrowRight');

    await mainWindow.waitForActiveTab('release-notes.md');
  });

  it('reopens a closed document when going back to it', async () => {
    await mainWindow.activateTab('getting-started.md');
    await mainWindow.closeTab('getting-started.md');
    await mainWindow.waitForTabs(['release-notes.md']);

    await mainWindow.pressShortcut('Alt+ArrowLeft');

    await mainWindow.waitForActiveTab('getting-started.md');
  });
});
