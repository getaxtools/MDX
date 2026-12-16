import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { WebApp } from '../../support/WebApp';

const SOURCE_FOLDER = String.raw`D:\Vault`;

describe('the notes import of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launchWithImportFolder(pickedImportFolder?: string): Promise<void> {
    app = await WebApp.launch(pickedImportFolder === undefined ? {} : { pickedImportFolder });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
    await new WebNotesPage(mainWindow).createNotesWorkspace('Journal');
  }

  it('imports from the folder the picker answers with and reports what it copied', async () => {
    await launchWithImportFolder(SOURCE_FOLDER);

    await mainWindow.runCommandFromPalette('Import Notes from a Folder…');

    await app.page.getByRole('status').filter({ hasText: '0 files were copied' }).first().waitFor();
    expect(await app.notesImportPickCount()).toBe(1);
    expect(await app.notesImportSources()).toEqual([SOURCE_FOLDER]);
  });

  it('imports nothing when the picker is cancelled', async () => {
    await launchWithImportFolder();

    await mainWindow.runCommandFromPalette('Import Notes from a Folder…');

    await expect.poll(() => app.notesImportPickCount()).toBe(1);
    expect(await app.page.getByRole('dialog').count()).toBe(0);
    expect(await app.notesImportSources()).toEqual([]);
  });
});
