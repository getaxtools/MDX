import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebProtectedNotesPage } from '../../pages/WebProtectedNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { WebApp, type WebLaunchOptions } from '../../support/WebApp';

const PASSWORD = 'correct horse battery';
const LOCKED_SECTION: NonNullable<WebLaunchOptions['protectedSection']> = {
  password: PASSWORD,
  notes: [{ title: 'Bank details', text: 'PIN 4821' }],
};

describe('unlocking a protected section', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let protectedNotes: WebProtectedNotesPage;

  async function launchLocked(options: WebLaunchOptions = {}): Promise<void> {
    app = await WebApp.launch({ ...options, protectedSection: LOCKED_SECTION });
    mainWindow = new WebMainWindowPage(app.page);
    protectedNotes = new WebProtectedNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await protectedNotes.createNotesWorkspace('Journal');
    await protectedNotes.waitForState('protectedNotes.section.locked');
  }

  afterEach(async () => {
    await app.quit();
  });

  it('unlock with password', async () => {
    await launchLocked();
    expect(await mainWindow.tabNames()).toEqual([]);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await protectedNotes.unlock(PASSWORD);
    await protectedNotes.waitForNoteTitles(['Bank details']);
    await protectedNotes.openNote('Bank details');

    expect(await mainWindow.documentText()).toContain('PIN 4821');
    expect(await app.windowTitle()).not.toContain('Bank details');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('wrong password stays locked', async () => {
    await launchLocked();

    await protectedNotes.enterPassword('not the password');

    expect(await protectedNotes.unlockProblem()).toBe('That password did not open the protected notes.');
    expect(await protectedNotes.headingName()).toBe('Protected notes Locked');
    expect(await protectedNotes.noteTitles()).toEqual([]);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('fills the open note with the system highlight in a contrast theme', async () => {
    await launchLocked({ forcedColors: 'active' });

    await protectedNotes.unlock(PASSWORD);
    await protectedNotes.openNote('Bank details');
    await waitForSystemHighlightFill(protectedNotes.openNoteRow());
  });
});
