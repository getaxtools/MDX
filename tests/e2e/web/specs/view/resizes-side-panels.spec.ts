import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DEFAULT_EXPLORER_WIDTH_PX = 260;

describe('resizing the side panels', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Getting started');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('keeps the breadcrumbs and the document toolbar apart when a wide Explorer leaves little room', async () => {
    await mainWindow.dragSplitter('sidebar.resize', 400);
    await expect
      .poll(() => mainWindow.splitterValue('sidebar.resize'))
      .toBeGreaterThan(DEFAULT_EXPLORER_WIDTH_PX + 300);

    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('narrows the side bar showing the Outline with the arrow keys and restores it with a double-click', async () => {
    await mainWindow.pressShortcut('Ctrl+Shift+O');
    const splitter = mainWindow.splitter('sidebar.resize');

    await splitter.press('ArrowLeft');
    await expect.poll(() => mainWindow.splitterValue('sidebar.resize')).toBe(DEFAULT_EXPLORER_WIDTH_PX - 16);
    await splitter.dblclick();

    await expect.poll(() => mainWindow.splitterValue('sidebar.resize')).toBe(DEFAULT_EXPLORER_WIDTH_PX);
  });
});
