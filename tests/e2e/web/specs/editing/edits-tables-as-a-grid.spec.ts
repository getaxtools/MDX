import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'stock.md';
const TABLE_LINES = ['| Fruit | Count |', '|:------|------:|', '| Pear  |     2 |', '| Plum  |    10 |'];
const TEXT = ['# Stock', '', ...TABLE_LINES, '', 'End', ''].join('\n');

describe('tables in Rich text', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: TEXT } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Stock');
    await mainWindow.openEditor();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('edit a cell in the grid, save, only that cell changed in the file', async () => {
    await app.page.locator('.cm-rich-table td').first().click();
    await app.page
      .locator('[role="grid"][aria-label="Table, 3 rows, 2 columns"]')
      .waitFor({ state: 'attached' });
    await app.page.locator('.cm-table-live-cell', { hasText: /^Pear$/ }).waitFor({ state: 'attached' });
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.typeInFocusedField('s|');
    await mainWindow.pressShortcut('ArrowDown');
    await mainWindow.typeInFocusedField('!');
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);

    const saved = (await app.documentText(DOCUMENT))?.split('\n');
    expect(saved?.slice(2, 6)).toEqual([
      TABLE_LINES[0],
      TABLE_LINES[1],
      String.raw`| Pears\|  |     2 |`,
      '| !Plum  |    10 |',
    ]);
    expect(await app.page.locator('[role="grid"]').count()).toBeGreaterThan(0);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
