import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const NEW_FOLDER = String.raw`C:\Users\Ana\Documents\Moved Notes`;
const MOVING_STATUS = 'notes are read-only';
const PLAN_TEXT = '# Plan\n\nSee [[Paris]].\n';

describe('moving the notes folder', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      notes: { 'Trips/Paris.md': '# Paris\n\nCoffee with a quokka.\n', 'Plan.md': PLAN_TEXT },
      pickedFolder: NEW_FOLDER,
      holdsNotesMoves: true,
    });
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
  });

  afterEach(async () => {
    await app.quit();
  });

  it('typing is refused during a move', async () => {
    await notesPage.openNote('Plan');
    await mainWindow.startEditing();
    await notesPage.startMovingNotes(NEW_FOLDER);
    await notesPage.confirmMovingNotes();
    await mainWindow.waitForStatusBarText(MOVING_STATUS);

    await mainWindow.typeAtEndOfDocument(' typed during the move');

    expect(await mainWindow.editorText()).not.toContain('typed during the move');
    expect(await mainWindow.statusBar().innerText()).toContain(MOVING_STATUS);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await app.finishNotesMove();
    await notesPage.removalOffer(NEW_FOLDER).waitFor();
    await mainWindow.pressShortcut('Escape');
    expect(await app.noteText('Plan.md')).toBe(PLAN_TEXT);
  });
});
