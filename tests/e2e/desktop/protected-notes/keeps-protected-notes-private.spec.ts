import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { ProtectedNotesPage } from '../../pages/ProtectedNotesPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const PASSWORD = 'correct horse battery';
const SEARCH_WAIT_MS = 10_000;

describe('keeping protected notes out of the rest of the app', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let protectedNotes: ProtectedNotesPage;

  async function launch(): Promise<void> {
    app = await DesktopApp.launch({ workspace });
    mainWindow = new MainWindowPage(app.browser);
    protectedNotes = new ProtectedNotesPage(app.browser, mainWindow);
  }

  async function createPlainNote(name: string): Promise<void> {
    await app.browser.$('button[aria-label="New Note"]').click();
    const input = app.browser.$('input[aria-label="Name of the new note"]');
    await input.setValue(name);
    await mainWindow.pressKeyOn(input, 'Enter');
    await mainWindow.waitForActiveTab(`${name}.md`);
  }

  async function writeAndSave(text: string, tabName: string): Promise<void> {
    await mainWindow.typeAtEndOfDocument(text);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(tabName);
  }

  /** Searches until the index has caught up, as it builds in the background after a save. */
  async function searchUntilFound(query: string, expectedNames: readonly string[]): Promise<void> {
    await app.browser.waitUntil(
      async () => {
        const found = await mainWindow.searchedDocumentNames(query);
        return JSON.stringify([...found].sort()) === JSON.stringify([...expectedNames].sort());
      },
      {
        timeout: SEARCH_WAIT_MS,
        timeoutMsg: `The search for "${query}" did not find ${expectedNames.join(', ')}`,
      },
    );
  }

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    await launch();
    await mainWindow.emptyStateText();
    await protectedNotes.createNotesWorkspace('Journal');
    await protectedNotes.setUp(PASSWORD);
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('search outside the section finds only plain notes while it is locked', async () => {
    await protectedNotes.createNote('Payslip');
    await writeAndSave('salary 5200', 'Payslip');
    await createPlainNote('Review');
    await writeAndSave('salary review in March', 'Review.md');
    await protectedNotes.lockFromHeader();

    await mainWindow.pressShortcut('Ctrl+Shift+F');
    await searchUntilFound('salary', ['Review.md']);

    expect(await mainWindow.searchedDocumentNames('salary')).toEqual(['Review.md']);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('restart without protected tabs restores only the plain tab', async () => {
    await createPlainNote('Groceries');
    await protectedNotes.createNote('Bank details');
    await mainWindow.waitForTabs(['Groceries.md', 'Bank details']);
    await app.browser.waitUntil(
      () => {
        const saved = workspace.savedSessionTabsOf('Journal');
        return (
          JSON.stringify(saved?.tabFileNames) === JSON.stringify(['Groceries.md']) &&
          saved?.activeTabFileName === undefined
        );
      },
      { timeoutMsg: 'The saved session did not drop the protected tab' },
    );

    await app.quit();
    await launch();

    await protectedNotes.waitForState('protectedNotes.section.locked');
    await mainWindow.waitForTabs(['Groceries.md']);
    expect(await mainWindow.tabNames()).toEqual(['Groceries.md']);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });
});
