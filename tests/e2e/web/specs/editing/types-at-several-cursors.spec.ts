import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'list.md';

describe('several cursors', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: 'one\ntwo\nthree\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs([DOCUMENT]);
    await mainWindow.startEditing();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Ctrl+Alt+Down twice then typing edits three lines', async () => {
    await mainWindow.editorTextBox().click();
    await mainWindow.pressShortcut('Ctrl+Home');
    await mainWindow.pressShortcut('Ctrl+Alt+ArrowDown');
    await mainWindow.pressShortcut('Ctrl+Alt+ArrowDown');
    await mainWindow.waitForStatusBarText('3 cursors');

    await mainWindow.typeInFocusedField('- ');

    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('- one\n- two\n- three\n');
  });
});
