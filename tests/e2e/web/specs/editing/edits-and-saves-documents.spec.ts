import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const WINDOWS_DOCUMENT = 'windows.md';
const WINDOWS_TEXT = '# Title\r\n\r\nFirst line.\r\n';

describe('editing a document', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [WINDOWS_DOCUMENT]: WINDOWS_TEXT } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.documentHeading();
    await mainWindow.startEditing();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('makes the selected word bold with Ctrl+B', async () => {
    await mainWindow.typeAtEndOfDocument('word');
    await mainWindow.pressShortcut('Shift+Home');

    await mainWindow.pressShortcut('Ctrl+B');
    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab(WINDOWS_DOCUMENT);
    expect(await app.documentText(WINDOWS_DOCUMENT)).toBe('# Title\r\n\r\nFirst line.\r\n**word**');
  });

  it('asks before closing a document with unsaved changes and leaves the file alone on Don’t Save', async () => {
    await mainWindow.typeAtEndOfDocument('Not wanted.');
    await mainWindow.waitForUnsavedTab(WINDOWS_DOCUMENT);

    await mainWindow.pressShortcut('Ctrl+W');
    await mainWindow.answerUnsavedChanges('saving.unsavedDialog.discard');

    await mainWindow.waitForTabs([]);
    expect(await app.documentText(WINDOWS_DOCUMENT)).toBe(WINDOWS_TEXT);
  });

  it('keeps edits when another program changes the file, and reloads it on request', async () => {
    await mainWindow.typeAtEndOfDocument('Mine.');
    await mainWindow.waitForUnsavedTab(WINDOWS_DOCUMENT);

    await app.writeDocument(WINDOWS_DOCUMENT, '# Changed elsewhere\r\n');
    await app.reportChange(WINDOWS_DOCUMENT);
    await mainWindow.waitForNotice('editing.conflict.message', { path: WINDOWS_DOCUMENT });
    await mainWindow.clickNoticeAction('editing.conflict.reload');

    await mainWindow.waitForSavedTab(WINDOWS_DOCUMENT);
    await expect.poll(() => mainWindow.editorText()).toContain('# Changed elsewhere');
  });

  it('reverts to the saved text from the command palette', async () => {
    await mainWindow.typeAtEndOfDocument('Unwanted.');
    await mainWindow.waitForUnsavedTab(WINDOWS_DOCUMENT);

    await mainWindow.runCommandFromPalette('Revert to Saved', 'revert');

    await mainWindow.waitForSavedTab(WINDOWS_DOCUMENT);
    expect(await mainWindow.editorText()).not.toContain('Unwanted.');
  });

  it('closes brackets and backticks as they are typed', async () => {
    await mainWindow.typeAtEndOfDocument('(');
    await mainWindow.typeAtEndOfDocument('`');

    await expect.poll(() => mainWindow.editorText()).toContain('()``');
  });

  it('undoes typing with Undo from the command palette', async () => {
    await mainWindow.typeAtEndOfDocument('To be undone.');
    await mainWindow.waitForUnsavedTab(WINDOWS_DOCUMENT);

    await mainWindow.runCommandFromPalette('Undo');

    await mainWindow.waitForSavedTab(WINDOWS_DOCUMENT);
  });
});
