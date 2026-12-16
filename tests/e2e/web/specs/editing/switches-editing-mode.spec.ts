import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'modes.md';
const DOCUMENT_TEXT =
  'A setext heading\r\n================\r\n\r\nSome _emphasis_ and **strong** text.\r\n\r\n1) first\r\n2) second\r\n\r\nCafé au lait.\r\n';

describe('switching between Rich text and Source', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: DOCUMENT_TEXT } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('A setext heading');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Ctrl+E switches to editing and back', async () => {
    await mainWindow.pressShortcut('Ctrl+E');
    const sourceBox = app.page.getByRole('textbox', { name: 'Source of modes.md', exact: true });
    await sourceBox.waitFor();

    await mainWindow.pressShortcut('Ctrl+E');

    await sourceBox.waitFor({ state: 'detached' });
    await mainWindow.waitForDocumentHeading('A setext heading');
  });

  it('Ctrl+/ switches to Source and back', async () => {
    await mainWindow.openEditor();
    expect(await mainWindow.isEditorInRichText()).toBe(true);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.switchEditingMode();
    expect(await mainWindow.isEditorInRichText()).toBe(false);
    await mainWindow.switchEditingMode();

    expect(await mainWindow.isEditorInRichText()).toBe(true);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
