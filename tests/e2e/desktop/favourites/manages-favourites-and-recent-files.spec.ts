import { rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('managing favourites and recent files', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;

  beforeEach(() => {
    workspace = TestWorkspace.create();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('marks a favourite whose file was deleted, without removing it', async () => {
    const fileNames = ['getting-started.md', 'release-notes.md'];
    app = await DesktopApp.launch({ workspace, documentFileNames: fileNames });
    const mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForTabs(fileNames);
    for (const fileName of fileNames) {
      await mainWindow.activateTab(fileName);
      await mainWindow.waitForActiveTab(fileName);
      await mainWindow.toggleFavourite();
    }
    await mainWindow.waitForFavourites(fileNames);

    rmSync(workspace.documentPath('release-notes.md'));

    await mainWindow.waitForFavourites(['getting-started.md', 'release-notes.md (not found)']);
  });
});
