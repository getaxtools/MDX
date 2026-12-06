import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('wiki-link suggestions while editing a note', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      notes: {
        'Inbox.md': '# Inbox\n\nRead ',
        'Projects/Plan.md': '# Plan\n\n## Goals\n\nShip it.\n',
        'Projects/Planning.md': '# Planning\n',
      },
    });
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
    await notesPage.openNote('Inbox');
    await mainWindow.waitForBacklinksHeading('Linked from no other note');
    await mainWindow.startEditing();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('typing the start of a link suggests the matching notes', async () => {
    await mainWindow.typeAtEndOfDocument('[[pl');

    await expect.poll(() => notesPage.suggestionLabels()).toEqual(['Plan', 'Planning']);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('choosing a heading writes the link and closes the brackets', async () => {
    await mainWindow.typeAtEndOfDocument('[[Plan#go');
    await expect.poll(() => notesPage.suggestionLabels()).toEqual(['Goals']);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.pressShortcut('Enter');
    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab('Inbox.md');
    expect(await app.noteText('Inbox.md')).toBe('# Inbox\n\nRead [[Plan#Goals]]');
  });
});
