import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'drag.md';

describe('dragging blocks in Rich text', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      writtenDocuments: { [DOCUMENT]: 'Alpha first.\n\nBravo second.\n\nCharlie third.\n' },
    });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs([DOCUMENT]);
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+Home');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('drag a paragraph below another', async () => {
    const handle = app.page.locator('button[aria-label="Actions for the paragraph starting “Alpha first.”"]');
    await handle.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    const from = await handle.boundingBox();
    const lastLine = await app.page.locator('.cm-line', { hasText: 'Charlie third.' }).boundingBox();
    if (!from || !lastLine) throw new Error('The handle or the last paragraph is not shown');
    const x = from.x + from.width / 2;
    await app.page.mouse.move(x, from.y + 4);
    await app.page.mouse.down();
    await app.page.mouse.move(x, lastLine.y + lastLine.height + 4, { steps: 8 });
    await app.page.mouse.up();
    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('Bravo second.\n\nCharlie third.\n\nAlpha first.\n');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
