import { createTranslator } from '@mdx/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { WebApp } from '../../support/WebApp';

const translator = createTranslator();

describe('links to a renamed note', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      notes: {
        'Plan.md': '# Plan\n\nThe plan.\n',
        'Inbox.md': '# Inbox\n\nRead the [[Plan]] today.\n',
      },
    });
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
  });

  afterEach(async () => {
    await app.quit();
  });

  it('renaming a note offers to update the links and updates them', async () => {
    await notesPage.openNote('Plan');

    await notesPage.renameNoteLinkedFromOthers('Plan', 'Strategy');

    const dialog = app.page.getByRole('dialog', {
      name: translator.translate('notes.linkUpdates.title', { name: 'Strategy' }),
    });
    await dialog.getByRole('button', { name: translator.translate('notes.linkUpdates.update') }).click();

    await mainWindow.waitForNotice('notes.linkUpdates.updated', { links: '1', notes: '1', indexing: 'no' });
    expect(await app.noteText('Inbox.md')).toBe('# Inbox\n\nRead the [[Strategy]] today.\n');
  });
});
