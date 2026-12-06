import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'blocks.md';

describe('the block menu', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: 'First.\n\nSecond.\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs([DOCUMENT]);
    await mainWindow.startEditing();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Shift+F10 then Move down', async () => {
    await mainWindow.editorTextBox().click();
    await mainWindow.pressShortcut('Ctrl+Home');

    await mainWindow.pressShortcut('Shift+F10');
    const menu = app.page.getByRole('menu');
    await menu.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await menu.getByRole('menuitem', { name: /Move Block Down/ }).click();

    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('Second.\n\nFirst.\n');
  });
});
