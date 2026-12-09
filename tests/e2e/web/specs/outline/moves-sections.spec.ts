import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'sections.md';

describe('moving sections from the outline', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      writtenDocuments: { [DOCUMENT]: '# Guide\r\n\r\n## A\r\n\r\nOne.\r\n\r\n## B\r\n\r\nTwo.\r\n' },
    });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Guide');
    await mainWindow.showOutline();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('reorder two sections from the outline and the tab shows unsaved changes', async () => {
    await mainWindow.outline().getByRole('button', { name: 'A', exact: true }).focus();

    await mainWindow.pressShortcut('Alt+Shift+ArrowDown');

    await mainWindow.waitForUnsavedTab(DOCUMENT);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe(
      '# Guide\r\n\r\n## B\r\n\r\nTwo.\r\n\r\n## A\r\n\r\nOne.\r\n',
    );
  });
});
