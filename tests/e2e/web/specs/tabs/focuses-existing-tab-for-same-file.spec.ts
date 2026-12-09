import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

describe('opening a file that is already open', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md', 'release-notes.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForActiveTab('release-notes.md');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('focuses the existing tab instead of opening a duplicate', async () => {
    await app.requestDocuments(['getting-started.md']);

    await mainWindow.waitForActiveTab('getting-started.md');
    expect(await mainWindow.tabNames()).toEqual(['getting-started.md', 'release-notes.md']);
  });
});
