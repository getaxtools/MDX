import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'table.md';

describe('tables in the editor', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      writtenDocuments: { [DOCUMENT]: '| Name | Size |\n|---|---|\n| a | 1 |' },
    });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs([DOCUMENT]);
    await mainWindow.startEditing();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Tab through a table in Source mode', async () => {
    await mainWindow.typeAtEndOfDocument('');
    await mainWindow.pressShortcut('Tab');
    await mainWindow.typeInFocusedField('b');
    await mainWindow.pressShortcut('Tab');
    await mainWindow.typeInFocusedField('2');

    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('| Name | Size |\n|---|---|\n| a | 1 |\n| b | 2 |');
  });
});
