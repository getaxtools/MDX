import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NOTES_FOLDER } from '../../harness/HarnessSeed';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const MISSING_HEADING = 'Your notes folder is not available';

describe('a Notes workspace whose folder is missing', () => {
  let app: WebApp;

  beforeEach(async () => {
    app = await WebApp.launch();
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
    await new WebNotesPage(mainWindow).createNotesWorkspace('Journal');
    app = await app.restart({ notesFolderIsMissing: true });
  });

  afterEach(async () => {
    await app.quit();
  });

  it('an unavailable location shows the three actions', async () => {
    const panel = app.page.locator('main[aria-labelledby="notes-location-missing-heading"]');
    await app.page.getByRole('heading', { name: MISSING_HEADING }).waitFor();

    const buttons = (await panel.getByRole('button').allInnerTexts()).map((label) => label.trim());

    expect(buttons).toEqual(['Try Again', 'Locate Folder…', 'Choose Another Folder…']);
    expect((await panel.innerText()).toLowerCase()).toContain(DEFAULT_NOTES_FOLDER.toLowerCase());
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('Try Again shows the notes once the folder is back', async () => {
    const heading = app.page.getByRole('heading', { name: MISSING_HEADING });
    await heading.waitFor();
    await app.bringNotesFolderBack();

    await app.page.getByRole('button', { name: 'Try Again', exact: true }).click();

    await heading.waitFor({ state: 'detached' });
    expect(await app.windowTitle()).toBe('Journal - MDX');
  });
});
