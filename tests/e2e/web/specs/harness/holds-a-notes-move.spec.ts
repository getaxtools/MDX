import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { WebApp } from '../../support/WebApp';

const MOVED_FOLDER = String.raw`C:\Users\Ana\Documents\Moved Notes`;
const READ_ONLY_STATUS = 'notes are read-only';

describe('the Notes move of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      notes: { 'Plan.md': '# Plan\n' },
      pickedFolder: MOVED_FOLDER,
      holdsNotesMoves: true,
    });
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
    await notesPage.startMovingNotes(MOVED_FOLDER);
  });

  afterEach(async () => {
    await app.quit();
  });

  it('keeps the move running until the test lets it finish', async () => {
    await notesPage.confirmMovingNotes();

    await mainWindow.waitForStatusBarText(READ_ONLY_STATUS);
    expect(await notesPage.removalOffer(MOVED_FOLDER).count()).toBe(0);
    await app.finishNotesMove();

    await notesPage.removalOffer(MOVED_FOLDER).waitFor();
    await expect.poll(() => mainWindow.statusBar().innerText()).not.toContain(READ_ONLY_STATUS);
  });

  it('records the steps the app asked the move to take', async () => {
    await notesPage.confirmMovingNotes();
    await mainWindow.waitForStatusBarText(READ_ONLY_STATUS);
    await app.finishNotesMove();
    await notesPage.removalOffer(MOVED_FOLDER).waitFor();

    await notesPage.removalOffer(MOVED_FOLDER).getByRole('button', { name: 'Keep the Old Copy' }).click();

    await expect
      .poll(async () => (await app.notesMoveCalls()).map((call) => call.split(' ')[0]))
      .toEqual(['plan', 'run', 'switch', 'finish', 'keep']);
  });
});
