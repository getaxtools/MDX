import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const INBOX_TEXT = '# Inbox\n\nSee [[Plan|the plan]]';
const PLAN_TEXT = '# Plan\n';

describe('wiki-links in Rich text', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ notes: { 'Inbox.md': INBOX_TEXT, 'Plan.md': PLAN_TEXT } });
    mainWindow = new WebMainWindowPage(app.page);
    const notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
    await notesPage.openNote('Inbox');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('a wiki-link shows without its brackets until the caret reaches it, and the note is unchanged', async () => {
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+Home');
    // The editor marks wiki-link text with a class only; it has no role of its own.
    await app.page.locator('.cm-rich-wiki-link').waitFor();
    expect(await mainWindow.editorText()).not.toContain('[[');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.pressShortcut('Ctrl+End');

    await expect.poll(() => mainWindow.editorText()).toContain('[[Plan|the plan]]');
    await mainWindow.waitForSavedTab('Inbox.md');
    expect(await app.noteText('Inbox.md')).toBe(INBOX_TEXT);
    expect(await app.noteText('Plan.md')).toBe(PLAN_TEXT);
    expect(await app.notePaths()).toEqual(['Inbox.md', 'Plan.md']);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
