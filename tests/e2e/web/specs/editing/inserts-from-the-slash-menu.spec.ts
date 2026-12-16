import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'insert.md';

describe('the insert menu', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Title\n\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Title');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('type /tab, Enter inserts a table', async () => {
    await mainWindow.pressShortcut('Ctrl+,');
    await app.page.getByRole('dialog').waitFor();
    await app.page.locator('#setting-slashMenuInSource').click();
    await mainWindow.pressShortcut('Escape');
    await mainWindow.startEditing();

    await mainWindow.typeAtEndOfDocument('/tab');
    await app.page.locator('.cm-tooltip-autocomplete [role="option"]').first().waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Enter');
    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe(
      '# Title\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |',
    );
  });
});
