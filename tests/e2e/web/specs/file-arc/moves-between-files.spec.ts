import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebFileArcPage } from '../../pages/WebFileArcPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const ACTIVE_FILE = 'getting-started.md';
const WHEEL_SETTING = 'select#setting-ctrlWheel';

describe('moving between files with the file arc', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let fileArc: WebFileArcPage;

  async function zoomShown(): Promise<string> {
    return /\d+%/.exec(await mainWindow.statusBar().innerText())?.[0] ?? '';
  }

  beforeEach(async () => {
    app = await WebApp.launch({ showsDocumentsFolder: true, documentFileNames: [ACTIVE_FILE] });
    mainWindow = new WebMainWindowPage(app.page);
    fileArc = new WebFileArcPage(app.page);
    await mainWindow.waitForActiveTab(ACTIVE_FILE);
    await mainWindow.waitForDocumentHeading('Getting started');
    await mainWindow.treeItem('explorer.folders.title', ACTIVE_FILE).waitFor();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('ctrl+down and letting go of ctrl opens the next file', async () => {
    await fileArc.holdControl();
    await fileArc.pressArrow('ArrowDown');
    await fileArc.waitForOpen();
    const highlighted = await fileArc.highlightedName();

    expect(highlighted).not.toBe(ACTIVE_FILE);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await fileArc.letGoOfControl();

    await mainWindow.waitForActiveTab(highlighted);
    await fileArc.waitForClosed();
    expect(await mainWindow.tabNames()).toEqual([ACTIVE_FILE, highlighted]);
  });

  it('esc keeps the current file', async () => {
    await fileArc.holdControl();
    await fileArc.pressArrow('ArrowDown');
    await fileArc.waitForOpen();
    await fileArc.pressWithControl('Escape');
    await fileArc.letGoOfControl();

    await fileArc.waitForClosed();
    expect(await mainWindow.tabNames()).toEqual([ACTIVE_FILE]);
    expect(await mainWindow.activeTabName()).toBe(ACTIVE_FILE);
  });

  it('ctrl and the wheel open the arc without zooming', async () => {
    const zoomBefore = await zoomShown();

    await fileArc.holdControl();
    const isDefaultKept = await fileArc.turnWheelOverDocument(100);
    await fileArc.waitForOpen();

    expect(isDefaultKept).toBe(false);
    expect(await zoomShown()).toBe(zoomBefore);
    await fileArc.pressWithControl('Escape');
    await fileArc.letGoOfControl();
  });

  it('zooms brings back wheel zoom', async () => {
    await mainWindow.pressShortcut('Ctrl+,');
    await app.page.locator(WHEEL_SETTING).selectOption('zoom');
    await mainWindow.pressShortcut('Escape');
    await app.page.locator(WHEEL_SETTING).waitFor({ state: 'detached' });

    await fileArc.holdControl();
    await fileArc.turnWheelOverDocument(-100);
    await fileArc.letGoOfControl();

    await mainWindow.waitForStatusBarText('110%');
    expect(await fileArc.isOpen()).toBe(false);
  });
});
