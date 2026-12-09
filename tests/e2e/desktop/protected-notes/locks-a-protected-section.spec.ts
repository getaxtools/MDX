import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { ProtectedNotesPage } from '../../pages/ProtectedNotesPage';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

const PASSWORD = 'correct horse battery';

describe('locking a protected section on the real app', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let protectedNotes: ProtectedNotesPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace });
    mainWindow = new MainWindowPage(app.browser);
    protectedNotes = new ProtectedNotesPage(app.browser, mainWindow);
    await mainWindow.emptyStateText();
    await protectedNotes.createNotesWorkspace('Journal');
    await protectedNotes.setUp(PASSWORD);
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('forget this PC asks for the password on the real app', async () => {
    await protectedNotes.createNote('Bank details');
    await protectedNotes.lockFromStatusBar();
    await protectedNotes.waitForState('protectedNotes.section.locked');
    await mainWindow.waitForTabs([]);
    await protectedNotes.unlock(PASSWORD, { shouldRemember: true });
    await protectedNotes.lockFromHeader();

    expect(await protectedNotes.hasPasswordField()).toBe(false);
    await protectedNotes.unlockOnThisPc();
    await protectedNotes.waitForState('protectedNotes.section.unlocked');
    await protectedNotes.forgetThisPc();
    await mainWindow.waitForNotice('protectedNotes.unlock.forgotten', {});
    await protectedNotes.lockFromHeader();

    expect(await protectedNotes.hasPasswordField()).toBe(true);
    await protectedNotes.unlock(PASSWORD);
  });
});
