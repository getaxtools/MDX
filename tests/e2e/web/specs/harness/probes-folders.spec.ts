import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const FIXTURE_FILE_NAMES = [
  'extended-syntax.md',
  'getting-started.md',
  'gfm-showcase.md',
  'math.md',
  'README.md',
  'release-notes.md',
  'script-in-document.md',
];

describe('the folder probe of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ showsDocumentsFolder: true });
    mainWindow = new WebMainWindowPage(app.page);
    await expect.poll(() => entryNames()).toEqual(FIXTURE_FILE_NAMES);
  });

  afterEach(async () => {
    await app.quit();
  });

  const entryNames = async () =>
    (
      await mainWindow
        .treeItem('explorer.folders.title', 'documents')
        .first()
        .locator('xpath=./following-sibling::ul/li/div[@role="treeitem"]')
        .allInnerTexts()
    ).map((name) => name.trim());

  it('lists a document added to a folder only once the watcher reports the change', async () => {
    await app.setDocumentsFolderContents(['added-later.md', ...FIXTURE_FILE_NAMES]);
    expect(await entryNames()).toEqual(FIXTURE_FILE_NAMES);

    await app.reportDocumentsFolderChange();

    await expect.poll(() => entryNames()).toEqual(['added-later.md', ...FIXTURE_FILE_NAMES]);
  });

  it('keeps the listing of a folder across a restart', async () => {
    await app.setDocumentsFolderContents(FIXTURE_FILE_NAMES.slice(0, 2));

    app = await app.restart();
    mainWindow = new WebMainWindowPage(app.page);

    await expect.poll(() => entryNames()).toEqual(FIXTURE_FILE_NAMES.slice(0, 2));
  });

  it('lists the documents of a folder kept as a favourite once it is expanded', async () => {
    await app.quit();
    app = await WebApp.launch({ favouritesDocumentsFolder: true });
    mainWindow = new WebMainWindowPage(app.page);

    await mainWindow.expandFavouriteFolder('documents');

    await mainWindow.waitForFavouriteFolderEntries('documents', FIXTURE_FILE_NAMES);
    expect(await mainWindow.treeItem('explorer.folders.title', 'documents').count()).toBe(0);
  });
});
