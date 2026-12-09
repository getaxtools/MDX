import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { WebApp } from '../../support/WebApp';

const NOTES = {
  'Inbox.md': '# Inbox\n\nSee [[Plan]].\n',
  'Projects/Plan.md': '# Plan\n\nBook the venue.\n',
};

describe('the notes seed of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launch(notes?: Readonly<Record<string, string>>): Promise<void> {
    app = await WebApp.launch(notes ? { notes } : {});
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
  }

  it('lists the seeded notes in the tree of a new Notes workspace', async () => {
    await launch(NOTES);

    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });

    await notesPage.noteRow('Inbox').waitFor();
  });

  it('offers the folder of a new Notes workspace as empty when no note is seeded', async () => {
    await launch();

    await notesPage.createNotesWorkspace('Journal', { holdsFiles: false });

    await expect.poll(() => notesPage.noteRow('Inbox').count()).toBe(0);
  });

  it('opens a seeded note as a document with the text it was given', async () => {
    await launch(NOTES);
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });

    await notesPage.openNote('Inbox');

    expect(await mainWindow.documentText()).toContain('See Plan.');
  });

  it('lists the seeded notes by their paths inside the Notes folder', async () => {
    await launch(NOTES);

    expect(await app.notePaths()).toEqual(['Inbox.md', 'Projects/Plan.md']);
  });

  it('reads a seeded note back by its path inside the Notes folder', async () => {
    await launch(NOTES);

    expect(await app.noteText('Projects/Plan.md')).toBe(NOTES['Projects/Plan.md']);
    expect(await app.noteText('Missing.md')).toBeUndefined();
  });
});
