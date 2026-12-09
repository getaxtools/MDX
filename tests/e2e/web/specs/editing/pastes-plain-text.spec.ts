import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'paste.md';

describe('Paste as Plain Text', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: 'Pasted: ' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs([DOCUMENT]);
    await mainWindow.startEditing();
    await mainWindow.pressShortcut('Ctrl+End');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Edit menu Paste as Plain Text inserts the plain text', async () => {
    await app.setClipboard({ text: String.raw`Area \(x\)` });

    // Native menus are out of reach of the driver; the palette runs the same command.
    await mainWindow.pressShortcut('Ctrl+Shift+P');
    await app.page.getByRole('dialog').getByRole('combobox').fill('>Paste as Plain Text');
    await app.page.getByRole('dialog').getByRole('option', { name: 'Paste as Plain Text' }).first().waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Enter');
    await mainWindow.waitForUnsavedTab(DOCUMENT);
    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe(String.raw`Pasted: Area \(x\)`);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
