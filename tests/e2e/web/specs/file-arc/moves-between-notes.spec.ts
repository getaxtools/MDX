import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebFileArcPage } from '../../pages/WebFileArcPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('moving between notes with the file arc', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;
  let fileArc: WebFileArcPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      notes: { 'Inbox.md': '# Inbox\n', 'MDX roadmap.md': '# MDX roadmap\n' },
    });
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    fileArc = new WebFileArcPage(app.page, 'notes');
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
  });

  afterEach(async () => {
    await app.quit();
  });

  it('ctrl+down opens the arc on the next note and letting go opens it', async () => {
    await notesPage.noteRow('Inbox').click();
    await mainWindow.waitForActiveTab('Inbox.md');

    await fileArc.holdControl();
    await fileArc.pressArrow('ArrowDown');
    await fileArc.waitForOpen();

    expect(await fileArc.highlightedName()).toBe('MDX roadmap');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await fileArc.letGoOfControl();

    await mainWindow.waitForActiveTab('MDX roadmap.md');
    await fileArc.waitForClosed();
  });
});
