import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NOTES_FOLDER } from '../../harness/HarnessSeed';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const NEW_FOLDER = String.raw`C:\Users\Ana\Documents\Moved Notes`;

describe('the old copy after moving the notes folder', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      notes: { 'Plan.md': '# Plan\n' },
      pickedFolder: NEW_FOLDER,
    });
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Enter on the removal offer keeps the old copy', async () => {
    await notesPage.startMovingNotes(NEW_FOLDER);
    await notesPage.confirmMovingNotes();
    const offer = notesPage.removalOffer(NEW_FOLDER);
    await offer.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    expect(await mainWindow.focusedElementText()).toBe('Keep the Old Copy');

    await mainWindow.pressShortcut('Enter');

    const kept = `The old copy of your notes is kept in ${DEFAULT_NOTES_FOLDER}.`.toLowerCase();
    const notice = app.page.locator('[role="status"][aria-live="polite"]');
    await expect.poll(async () => (await notice.innerText()).toLowerCase()).toContain(kept);
    expect(await offer.count()).toBe(0);
    expect((await app.notesMoveCalls()).map((call) => call.split(' ')[0])).toContain('keep');
    expect(await app.noteText('Plan.md')).toBe('# Plan\n');
  });
});
