import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'blocks.md';

describe('moving blocks in the editor', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      writtenDocuments: { [DOCUMENT]: '# Title\r\n\r\nFirst.\r\n\r\nSecond.\r\n' },
    });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Title');
    await mainWindow.startEditing();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Alt+Shift+Down moves a paragraph and is announced', async () => {
    await mainWindow.editorTextBox().click();
    await mainWindow.pressShortcut('Ctrl+Home');
    await mainWindow.pressShortcut('ArrowDown');
    await mainWindow.pressShortcut('ArrowDown');

    await mainWindow.pressShortcut('Alt+Shift+ArrowDown');

    await expect
      .poll(() => app.page.evaluate(() => document.querySelector('.cm-announced')?.textContent ?? ''))
      .toBe('Moved paragraph down.');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('# Title\r\n\r\nSecond.\r\n\r\nFirst.\r\n');
  });
});
