import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const BLOCKS_TEXT = [
  '---',
  'title: Blocks',
  'tags: [sample]',
  '---',
  '',
  '# Blocks',
  '',
  '> [!TIP]',
  '> Callouts keep their body as text.',
  '',
  '| A | B |',
  '|---|---|',
  '| 1 | 2 |',
  '',
  'The end.',
  '',
].join('\n');
const BLOCKS_LINE_COUNT = BLOCKS_TEXT.split('\n').length;

describe('blocks in Rich text', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function openInEditor(fileName: string, text: string, heading: string): Promise<void> {
    app = await WebApp.launch({ writtenDocuments: { [fileName]: text } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading(heading);
    await mainWindow.openEditor();
  }

  it('a formula renders, and a click shows its source and opens the equation editor on it', async () => {
    await openInEditor('formula.md', '# Formula\n\nIntro.\n\n$$\nE = mc^2\n$$\n\nEnd.\n', 'Formula');
    const formula = app.page.locator('[role="img"][aria-label="Formula E = mc^2"]');
    await formula.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await formula.click();

    await formula.waitFor({ state: 'detached' });
    expect(await mainWindow.editorTextBox().innerText()).toContain('$$');
    const equation = app.page.locator('[role="dialog"][aria-labelledby="equation-dialog-title"]');
    await equation.waitFor();
    expect(await app.page.locator('[role="textbox"][aria-label="TeX source"]').innerText()).toBe('E = mc^2');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Escape');
    await equation.waitFor({ state: 'detached' });
    await expect.poll(async () => (await mainWindow.editorState()).hasFocus).toBe(true);
    await mainWindow.waitForSavedTab('formula.md');
  });

  it('moving through callouts, a table and front matter leaves no unsaved changes', async () => {
    await openInEditor('blocks.md', BLOCKS_TEXT, 'Blocks');
    await app.page.locator('table[aria-label="Table, 2 rows, 2 columns"]').waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.pressShortcut('Ctrl+Home');
    for (let line = 0; line < BLOCKS_LINE_COUNT; line += 1) await mainWindow.pressShortcut('ArrowDown');
    for (let line = 0; line < BLOCKS_LINE_COUNT; line += 1) await mainWindow.pressShortcut('ArrowUp');

    await mainWindow.waitForSavedTab('blocks.md');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
