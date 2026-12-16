import { existsSync } from 'node:fs';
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

describe('moving a plain note into Protected Notes', () => {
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

  async function createPlainNote(name: string): Promise<void> {
    await app.browser.$('button[aria-label="New Note"]').click();
    const input = app.browser.$('input[aria-label="Name of the new note"]');
    await input.setValue(name);
    await mainWindow.pressKeyOn(input, 'Enter');
    await mainWindow.waitForActiveTab(`${name}.md`);
  }

  it('move a note in deletes the plain file once the user accepts the warning', async () => {
    await createPlainNote('Bank');
    expect(existsSync(join(notesFolder, 'Bank.md'))).toBe(true);

    await mainWindow.openContextMenuOn(await mainWindow.treeItem('notes.tree.title', 'Bank'));
    await mainWindow.chooseMenuItem('notes.tree.moveIntoProtected');
    const warning = app.browser.$('[role="alertdialog"]');
    await warning.waitForDisplayed();
    expect(await warning.getText()).toContain('cloud version history, backups');
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
    await warning.$(`button=${translator.translate('protectedNotes.moveIn.confirm')}`).click();

    await protectedNotes.waitForNoteTitles(['Bank']);
    await app.browser.waitUntil(() => !existsSync(join(notesFolder, 'Bank.md')));
    await mainWindow.waitForTabs([]);
    await protectedNotes.openNote('Bank');
  });
});
