import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

describe('recent files', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md', 'release-notes.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);
  });

  afterEach(async () => {
    await app.quit();
  });

  it('lists opened documents, most recent first', async () => {
    expect(await mainWindow.recentFileNames()).toEqual(['release-notes.md', 'getting-started.md']);
  });

  it('reopens a closed document from the recent files list', async () => {
    await mainWindow.closeTab('getting-started.md');
    await mainWindow.waitForTabs(['release-notes.md']);

    await mainWindow.openRecentFile('getting-started.md');

    await mainWindow.waitForTabs(['release-notes.md', 'getting-started.md']);
    expect(await mainWindow.documentHeading()).toBe('Getting started');
  });
});
