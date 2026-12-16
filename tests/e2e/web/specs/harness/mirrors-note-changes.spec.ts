import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { WebApp } from '../../support/WebApp';

const PLAN = '# Plan\n\nBook the venue.\n';

describe('the changes the Notes tree makes in the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch({ notes: { 'Plan.md': PLAN, 'Projects.md': '# Projects\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
  });

  afterEach(async () => {
    await app.quit();
  });

  it('moves the text of a renamed note to its new name', async () => {
    await notesPage.renameNote('Plan', 'Ideas');

    await expect.poll(() => app.noteText('Ideas.md')).toBe(PLAN);
    expect(await app.noteText('Plan.md')).toBeUndefined();
  });

  it('moves the text of a note put under another note', async () => {
    await notesPage.moveNoteUnder('Plan', 'Projects');

    await expect.poll(() => app.noteText('Projects/Plan.md')).toBe(PLAN);
    expect(await app.noteText('Plan.md')).toBeUndefined();
  });

  it('takes the text of a deleted note out of reach and puts it back on restore', async () => {
    await notesPage.moveNoteToTrash('Plan');
    await expect.poll(() => app.noteText('Plan.md')).toBeUndefined();

    const trash = await notesPage.openTrash();
    await trash.getByRole('button', { name: 'Restore Plan' }).click();

    await expect.poll(() => app.noteText('Plan.md')).toBe(PLAN);
  });
});
