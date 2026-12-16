import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { WebApp } from '../../support/WebApp';

describe('the Notes locations of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launch(options: Parameters<typeof WebApp.launch>[0] = {}): Promise<void> {
    app = await WebApp.launch(options);
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
  }

  it('suggests a folder inside the Documents folder the launch names', async () => {
    await launch({ knownFolders: { documents: String.raw`D:\Papers`, syncedFolders: [] } });

    await notesPage.startNewNotesWorkspace('Journal');

    expect(await notesPage.suggestedFolder()).toBe(String.raw`D:\Papers\MDX Notes`);
  });

  it('opens a Notes workspace again after a restart without losing its folder', async () => {
    await launch({ notes: { 'Plan.md': '# Plan\n' } });
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });

    app = await app.restart();
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);

    await notesPage.noteRow('Plan').waitFor();
    expect(await app.windowTitle()).toBe('Journal - MDX');
  });

  it('shows a Notes folder that is gone at the start as unavailable', async () => {
    await launch();
    await notesPage.createNotesWorkspace('Journal');

    app = await app.restart({ notesFolderIsMissing: true });

    await app.page.getByRole('heading', { name: 'Your notes folder is not available' }).waitFor();
  });

  it('shows the notes once the folder is back and Try Again is pressed', async () => {
    await launch();
    await notesPage.createNotesWorkspace('Journal');
    app = await app.restart({ notesFolderIsMissing: true });
    const heading = app.page.getByRole('heading', { name: 'Your notes folder is not available' });
    await heading.waitFor();

    await app.bringNotesFolderBack();
    await app.page.getByRole('button', { name: 'Try Again' }).click();

    await heading.waitFor({ state: 'detached' });
    expect(await app.windowTitle()).toBe('Journal - MDX');
  });
});
