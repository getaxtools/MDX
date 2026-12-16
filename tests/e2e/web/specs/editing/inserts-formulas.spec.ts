import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'math.md';
const EQUATION_DIALOG = '[role="dialog"][aria-labelledby="equation-dialog-title"]';

describe('formulas from the keyboard', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Math\n\nArea is ' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Math');
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+End');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Alt+= inserts a formula and it renders', async () => {
    await mainWindow.pressShortcut('Alt+=');
    const equation = app.page.locator(EQUATION_DIALOG);
    await equation.waitFor();
    await mainWindow.typeInFocusedField(String.raw`\pi r^2`);
    await app.page.locator('[role="group"][aria-label="Preview"] .katex').first().waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.pressShortcut('Enter');

    await equation.waitFor({ state: 'detached' });
    expect((await mainWindow.editorState()).hasFocus).toBe(true);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe(
      String.raw`# Math` + '\n\n' + String.raw`Area is $\pi r^2$`,
    );
    // The caret right after the formula shows its source; away from it, the formula renders.
    await mainWindow.pressShortcut('Ctrl+Home');
    await app.page
      .getByRole('img', { name: String.raw`Formula \pi r^2`, exact: true })
      .locator('.katex')
      .waitFor({ state: 'attached' });
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('Ctrl+Shift+M from the keyboard to the inserted display formula', async () => {
    await mainWindow.pressShortcut('Ctrl+Shift+M');
    const equation = app.page.locator(EQUATION_DIALOG);
    await equation.waitFor();
    await mainWindow.typeInFocusedField(String.raw`\sum_{i=1}^n i`);

    await mainWindow.pressShortcut('Ctrl+Enter');

    await equation.waitFor({ state: 'detached' });
    expect((await mainWindow.editorState()).hasFocus).toBe(true);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe(
      '# Math\n\nArea is \n$$\n' + String.raw`\sum_{i=1}^n i` + '\n$$',
    );
    await mainWindow.pressShortcut('Ctrl+Home');
    await app.page.getByRole('img', { name: String.raw`Formula \sum_{i=1}^n i`, exact: true }).waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('Ctrl+Enter inserts and Esc returns focus to the editor', async () => {
    await mainWindow.pressShortcut('Ctrl+Shift+M');
    await app.page.locator(EQUATION_DIALOG).waitFor();
    await mainWindow.typeInFocusedField('x');

    await mainWindow.pressShortcut('Escape');

    await app.page.locator(EQUATION_DIALOG).waitFor({ state: 'detached' });
    expect((await mainWindow.editorState()).hasFocus).toBe(true);

    await mainWindow.pressShortcut('Ctrl+Shift+M');
    await app.page.locator(EQUATION_DIALOG).waitFor();
    await mainWindow.typeInFocusedField('y');

    await mainWindow.pressShortcut('Ctrl+Enter');

    await app.page.locator(EQUATION_DIALOG).waitFor({ state: 'detached' });
    expect((await mainWindow.editorState()).hasFocus).toBe(true);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('# Math\n\nArea is \n$$\ny\n$$');
  });
});
