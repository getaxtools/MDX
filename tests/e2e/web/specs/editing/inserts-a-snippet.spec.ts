import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'faq.md';

describe('snippets', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Questions\n\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Questions');
    await mainWindow.startEditing();
    await mainWindow.typeAtEndOfDocument('');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('insert a snippet from the palette and fill two fields', async () => {
    await mainWindow.pressShortcut('Ctrl+Shift+P');
    const palette = app.page.getByRole('dialog');
    await palette.getByRole('combobox').fill('>Insert Snippet: Toggle');
    await palette.getByRole('option', { name: 'Insert Snippet: Toggle' }).first().waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Enter');
    await app.page.getByRole('dialog').waitFor({ state: 'detached' });

    await mainWindow.typeInFocusedField('Can I export?');
    await mainWindow.pressShortcut('Tab');
    await mainWindow.typeInFocusedField('Yes.');
    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('# Questions\n\n> [!NOTE]- Can I export?\n> Yes.');
  });
});
