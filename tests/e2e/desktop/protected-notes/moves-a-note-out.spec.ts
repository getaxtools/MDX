import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from '@mdx/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { ProtectedNotesPage } from '../../pages/ProtectedNotesPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const PASSWORD = 'correct horse battery';
const translator = createTranslator();

describe('moving a protected note out of Protected Notes', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let protectedNotes: ProtectedNotesPage;
  let notesFolder: string;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    notesFolder = join(workspace.homeDocumentsFolder, 'MDX Notes');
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

  it('move a note out writes it as a plain note once the user accepts the warning', async () => {
    await protectedNotes.createNote('Bank');
    await mainWindow.typeInFocusedField('PIN 4821');
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab('Bank');
    const plainFile = join(notesFolder, 'Bank.md');
    expect(existsSync(plainFile)).toBe(false);

    await mainWindow.openContextMenuOn(protectedNotes.noteRow('Bank'));
    await mainWindow.chooseMenuItem('protectedNotes.moveOut.menuItem');
    const warning = app.browser.$('[role="alertdialog"]');
    await warning.waitForDisplayed();
    expect(await warning.getText()).toContain('not encrypted');
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
    await warning.$(`button=${translator.translate('protectedNotes.moveOut.confirm')}`).click();

    await protectedNotes.waitForNoteTitles([]);
    await app.browser.waitUntil(() => existsSync(plainFile));
    expect(readFileSync(plainFile, 'utf8')).toContain('PIN 4821');
    await mainWindow.waitForTabs([]);
  });
});
