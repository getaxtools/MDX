import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('the note tree', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch();
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('create, rename and move a note, the tab follows', async () => {
    await notesPage.createNote('Plan');
    expect(await app.noteText('Plan.md')).toBe('');

    await notesPage.renameNote('Plan', 'Ideas');
    await mainWindow.waitForTabs(['Ideas.md']);
    expect(await app.noteText('Ideas.md')).toBe('');
    expect(await app.noteText('Plan.md')).toBeUndefined();

    await notesPage.createNote('Projects');
    await notesPage.moveNoteUnder('Ideas', 'Projects');

    await expect.poll(() => app.noteText('Projects/Ideas.md')).toBe('');
    expect(await app.noteText('Ideas.md')).toBeUndefined();
    await mainWindow.waitForTabs(['Ideas.md', 'Projects.md']);
    await mainWindow.activateTab('Ideas.md');
    expect(await app.windowTitle()).toBe('Ideas.md - Journal - MDX');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('a name another note has is refused with a message', async () => {
    await notesPage.createNote('Plan');

    await notesPage.startNewNote('plan');

    await mainWindow.waitForNotice('errors.document.nameTaken', { path: 'plan' });
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
