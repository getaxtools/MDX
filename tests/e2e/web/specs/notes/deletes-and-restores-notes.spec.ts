import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('the Notes trash', () => {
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

  it('delete and restore a note', async () => {
    await notesPage.createNote('Plan');

    await notesPage.noteRow('Plan').press('Delete');
    const question = app.page.getByRole('alertdialog');
    await question.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await question.getByRole('button', { name: 'Move to Trash' }).click();
    await mainWindow.waitForTabs([]);
    expect(await app.noteText('Plan.md')).toBeUndefined();

    const trash = await notesPage.openTrash();
    const restore = trash.getByRole('button', { name: 'Restore Plan' });
    await restore.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await restore.click();

    await expect.poll(() => app.noteText('Plan.md')).toBe('');
    await trash.getByText('The trash is empty.', { exact: true }).waitFor();
    const buttonLabels = await trash
      .locator('button')
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
    expect(buttonLabels).toEqual(['Close']);
    expect(await app.page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Close');
    await mainWindow.pressShortcut('Escape');
    await trash.waitFor({ state: 'detached' });
  });
});
