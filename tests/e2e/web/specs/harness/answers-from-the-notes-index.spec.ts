import { createTranslator } from '@mdx/i18n';
import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { WebApp } from '../../support/WebApp';

const translator = createTranslator();

const NOTES = {
  'Plan.md': '# Plan\n\nThe plan. #work\n',
  'Inbox.md': '# Inbox\n\nRead the [[Plan]] today.\n',
  'Work/Budget.md': '# Budget\n\nCosts. #work #money\n',
  'Work/Café.md': '# Café\n\nA quokka drinks coffee.\n',
};

describe('the notes index of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  afterEach(async () => {
    await app.quit();
  });

  async function openNotes(notes: Readonly<Record<string, string>> = NOTES): Promise<void> {
    app = await WebApp.launch({ notes });
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
  }

  it('lists the tags the notes carry with how many notes carry each', async () => {
    await openNotes();

    await app.page.locator('[role="treeitem"][aria-label="work, 2 notes"]').waitFor();
    await app.page.locator('[role="treeitem"][aria-label="money, 1 note"]').waitFor();
  });

  it('lists the notes linking to the shown note, and says when none does', async () => {
    await openNotes();

    await notesPage.openNote('Plan');
    await mainWindow.waitForBacklinksHeading('Linked from 1 note');
    await notesPage.openNote('Inbox');

    await mainWindow.waitForBacklinksHeading('Linked from no other note');
  });

  it('follows a note that links to another once its text changes', async () => {
    await openNotes();
    await notesPage.openNote('Plan');
    await mainWindow.waitForBacklinksHeading('Linked from 1 note');

    await app.writeNote('Work/Budget.md', '# Budget\n\nSee [[Plan]].\n');
    await app.reportNoteChange('Work/Budget.md');

    await mainWindow.waitForBacklinksHeading('Linked from 2 notes');
  });

  it('searches the words of the notes, ignoring case and accents', async () => {
    await openNotes();
    await mainWindow.pressShortcut('Ctrl+Shift+F');

    expect(await mainWindow.searchedDocumentNames('QUOKKA cafe')).toEqual(['Café.md']);
  });

  it('finds the notes a tag is on', async () => {
    await openNotes();
    await mainWindow.pressShortcut('Ctrl+Shift+F');

    expect((await mainWindow.searchedDocumentNames('tag:work')).sort()).toEqual(['Budget.md', 'Plan.md']);
  });

  it('plans the links to change in the notes that name a renamed note', async () => {
    await openNotes();
    await notesPage.openNote('Plan');

    await notesPage.renameNote('Plan', 'Strategy');

    const dialog = app.page.getByRole('dialog', {
      name: translator.translate('notes.linkUpdates.title', { name: 'Strategy' }),
    });
    await dialog.getByText('Read the [[Plan]] today.', { exact: true }).waitFor();
    await dialog.getByText('Read the [[Strategy]] today.', { exact: true }).waitFor();
  });
});
