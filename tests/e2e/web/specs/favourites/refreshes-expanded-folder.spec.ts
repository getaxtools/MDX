import { afterEach, beforeEach, describe, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const FIXTURE_ENTRIES = [
  'extended-syntax.md',
  'getting-started.md',
  'gfm-showcase.md',
  'math.md',
  'README.md',
  'release-notes.md',
  'script-in-document.md',
];

const AFTER_RENAME = [
  'extended-syntax.md',
  'formulas.md',
  'getting-started.md',
  'gfm-showcase.md',
  'README.md',
  'release-notes.md',
  'script-in-document.md',
];

describe('an expanded folder favourite', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ favouritesDocumentsFolder: true });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.expandFavouriteFolder('documents');
    await mainWindow.waitForFavouriteFolderEntries('documents', FIXTURE_ENTRIES);
  });

  afterEach(async () => {
    await app.quit();
  });

  it('shows the new name of a renamed document', async () => {
    await app.writeDocument('formulas.md', '# Formulas\n');
    await app.deleteDocument('math.md');
    await app.setDocumentsFolderContents(AFTER_RENAME);
    await app.reportDocumentsFolderChange();

    await mainWindow.waitForFavouriteFolderEntries('documents', AFTER_RENAME);
  });

  it('drops a document deleted by another program', async () => {
    await app.deleteDocument('release-notes.md');
    await app.setDocumentsFolderContents(FIXTURE_ENTRIES.filter((name) => name !== 'release-notes.md'));
    await app.reportDocumentsFolderChange();

    await mainWindow.waitForFavouriteFolderEntries(
      'documents',
      FIXTURE_ENTRIES.filter((name) => name !== 'release-notes.md'),
    );
  });
});
