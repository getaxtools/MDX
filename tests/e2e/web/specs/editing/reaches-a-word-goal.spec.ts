import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('word goals', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { 'essay.md': '# Essay\n\nOne two three.\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Essay');
    await mainWindow.startEditing();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('set a goal from the status bar and reach it', async () => {
    await mainWindow.statusBar().locator('button.words').click();
    const goal = app.page.locator('#word-goal');
    await goal.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await goal.fill('6');
    await app.page.getByRole('dialog').getByRole('button', { name: 'Set Goal' }).click();
    await mainWindow.waitForStatusBarText('4 of 6 words');
    await mainWindow.typeAtEndOfDocument('Four five.');

    await mainWindow.waitForStatusBarText('Word goal reached.');
  });
});
