import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const FIXTURE_FILE_NAMES = ['getting-started.md', 'release-notes.md'];

describe('the folder search of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ showsDocumentsFolder: true });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
  });

  afterEach(async () => {
    await app.quit();
  });

  async function search(query: string): Promise<void> {
    await mainWindow.pressShortcut('Ctrl+Shift+F');
    const searchBox = app.page.locator('input[type="search"][aria-label="Search in folders"]');
    await searchBox.fill(query);
    await mainWindow.pressShortcut('Enter');
  }

  const matchingLines = async () =>
    (await app.page.locator('button.match').allInnerTexts()).map((text) =>
      text.replace(/^.*Line \d+:\s*/s, ''),
    );

  it('finds text in the documents the folder lists', async () => {
    await search('Release notes');

    await expect.poll(matchingLines).toContain('# Release notes');
  });

  it('finds text a document holds since another program wrote it', async () => {
    await app.writeDocument('release-notes.md', 'Zebra crossing\n');

    await search('zebra');

    await expect.poll(matchingLines).toEqual(['Zebra crossing']);
  });

  it('leaves out a document the folder no longer lists', async () => {
    await app.writeDocument('release-notes.md', 'Zebra crossing\n');
    await app.setDocumentsFolderContents(FIXTURE_FILE_NAMES.filter((name) => name !== 'release-notes.md'));

    await search('zebra');

    await app.page.getByText('Nothing in the opened and favourite folders matches.').waitFor();
    expect(await matchingLines()).toEqual([]);
  });
});
