import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const INBOX_TEXT = '# Inbox\n\n![[Plan]]\n\n![[Missing]]\n\nThe end';
const PLAN_TEXT = '# Plan\n\nBook the venue.\n';

describe('embedded notes in Rich text', () => {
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

  it('an embedded note shows read-only, a missing one says Not found, and Enter opens the note', async () => {
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+Home');
    const plan = app.page.getByRole('region', { name: 'Embedded note Plan' });
    await plan.getByText('Book the venue.').waitFor();
    await app.page
      .getByRole('region', { name: 'Embedded note Missing' })
      .getByText('Not found: Missing', { exact: true })
      .waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await plan.press('Enter');

    await mainWindow.waitForActiveTab('Plan.md');
    expect(await app.noteText('Inbox.md')).toBe(INBOX_TEXT);
    expect(await app.noteText('Plan.md')).toBe(PLAN_TEXT);
    expect(await app.notePaths()).toEqual(['Inbox.md', 'Plan.md']);
  });
});
