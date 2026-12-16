import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'toolbox.md';

describe('the Formatting toolbar', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Toolbox\n\nplan\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Toolbox');
    await mainWindow.startEditing();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Bold button wraps a selection and the editor keeps focus', async () => {
    await mainWindow.pressShortcut('Ctrl+End');
    await mainWindow.pressShortcut('ArrowLeft');
    await mainWindow.pressShortcut('Shift+Home');
    const toolbar = app.page.getByRole('toolbar', { name: 'Formatting' });
    await toolbar.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await toolbar.getByRole('button', { name: 'Bold', exact: true }).click();
    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('# Toolbox\n\n**plan**\n');
    expect((await mainWindow.editorState()).hasFocus).toBe(true);
  });
});
