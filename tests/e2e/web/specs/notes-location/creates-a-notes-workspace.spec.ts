import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NOTES_FOLDER } from '../../harness/HarnessSeed';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('creating a Notes workspace', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch();
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Open in File Explorer is offered for the location', async () => {
    await notesPage.createNotesWorkspace('Journal');

    await mainWindow.pressShortcut('Ctrl+,');
    const section = app.page.locator('section[aria-labelledby="settings-section-notes"]');
    await section.waitFor();

    expect(await section.getByRole('button', { name: 'Open in File Explorer' }).count()).toBe(1);
    expect((await section.innerText()).toLowerCase()).toContain(DEFAULT_NOTES_FOLDER.toLowerCase());
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('a second Notes workspace suggests its own folder and never reuses the first', async () => {
    await notesPage.createNotesWorkspace('Journal');

    await notesPage.startNewNotesWorkspace('Work');
    const suggested = await notesPage.suggestedFolder();

    expect(suggested).toBe(`${DEFAULT_NOTES_FOLDER} - Work`);
  });
});
