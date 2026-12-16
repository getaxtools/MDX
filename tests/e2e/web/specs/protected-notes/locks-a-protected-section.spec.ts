import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebProtectedNotesPage } from '../../pages/WebProtectedNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const PASSWORD = 'correct horse battery';

describe('locking a protected section', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let protectedNotes: WebProtectedNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch();
    mainWindow = new WebMainWindowPage(app.page);
    protectedNotes = new WebProtectedNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await protectedNotes.createNotesWorkspace('Journal');
    await protectedNotes.setUp(PASSWORD);
  });

  afterEach(async () => {
    await app.quit();
  });

  it('lock from the command palette closes both protected tabs', async () => {
    await protectedNotes.createNote('Bank details');
    await protectedNotes.createNote('Passport');
    await mainWindow.waitForTabs(['Bank details', 'Passport']);
    await mainWindow.waitForStatusBarText('Protected notes unlocked');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.runCommandFromPalette('Lock Protected Notes');

    await mainWindow.waitForTabs([]);
    await protectedNotes.waitForState('protectedNotes.section.locked');
    expect(await mainWindow.statusBar().innerText()).not.toContain('Protected notes unlocked');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('locks from the status bar and with Ctrl+Alt+L', async () => {
    await protectedNotes.createNote('Bank details');
    await protectedNotes.lockFromStatusBar();
    await protectedNotes.waitForState('protectedNotes.section.locked');
    await protectedNotes.unlock(PASSWORD);
    await protectedNotes.openNote('Bank details');

    await mainWindow.pressShortcut('Ctrl+Alt+L');

    await protectedNotes.waitForState('protectedNotes.section.locked');
    await mainWindow.waitForTabs([]);
  });

  it('remembered unlock needs no password', async () => {
    await protectedNotes.lockFromHeader();
    await protectedNotes.unlock(PASSWORD, { shouldRemember: true });
    await protectedNotes.lockFromHeader();
    await protectedNotes.waitForState('protectedNotes.section.locked');

    expect(await protectedNotes.hasPasswordField()).toBe(false);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await protectedNotes.unlockOnThisPc();

    await protectedNotes.waitForState('protectedNotes.section.unlocked');
  });

  it('forget this PC asks for the password', async () => {
    await protectedNotes.lockFromHeader();
    await protectedNotes.unlock(PASSWORD, { shouldRemember: true });
    await protectedNotes.forgetThisPc();
    await mainWindow.waitForNotice('protectedNotes.unlock.forgotten', {});
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await protectedNotes.lockFromHeader();
    await protectedNotes.waitForState('protectedNotes.section.locked');

    expect(await protectedNotes.hasPasswordField()).toBe(true);
    await protectedNotes.unlock(PASSWORD);
  });
});
