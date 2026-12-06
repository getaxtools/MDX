import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'templates.md';
const EQUATION_DIALOG = '[role="dialog"][aria-labelledby="equation-dialog-title"]';
const GROUPS_BEFORE_COMMON_FORMULAS = 6;

describe('the equation template gallery', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Templates\n\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Templates');
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+End');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('choosing the quadratic formula from the keyboard writes it as a display formula', async () => {
    await mainWindow.pressShortcut('Ctrl+Shift+M');
    const equation = app.page.locator(EQUATION_DIALOG);
    await equation.waitFor();
    const firstTemplate = app.page.locator('[role="grid"] [role="gridcell"][title="Fraction"]');
    await firstTemplate.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await firstTemplate.focus();
    for (let group = 0; group < GROUPS_BEFORE_COMMON_FORMULAS; group += 1)
      await mainWindow.pressShortcut('ArrowDown');
    await mainWindow.pressShortcut('Enter');
    await mainWindow.pressShortcut('Ctrl+Enter');

    await equation.waitFor({ state: 'detached' });
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe(
      '# Templates\n\n$$\n' + String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}` + '\n$$',
    );
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
