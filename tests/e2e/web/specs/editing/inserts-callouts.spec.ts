import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'callouts.md';

describe('callouts in Rich text', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Notes\n\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs([DOCUMENT]);
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+End');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('insert a callout, change it to Warning, save, file matches the expected bytes', async () => {
    const toolbar = app.page.getByRole('toolbar', { name: 'Formatting' });
    await toolbar.getByRole('button', { name: 'Callout', exact: true }).click();
    await app.page.locator('.cm-content .cm-rich-callout').first().waitFor();
    await mainWindow.typeInFocusedField('Remember the backup.');
    await mainWindow.pressShortcut('Ctrl+Home');

    const typeButton = app.page.getByRole('button', { name: 'Change callout type', exact: true });
    await typeButton.click();
    const menu = app.page.getByRole('menu', { name: 'Change callout type' });
    await menu.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await menu.getByRole('menuitem', { name: 'Warning', exact: true }).click();
    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('# Notes\n\n> [!WARNING]\n> Remember the backup.');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
