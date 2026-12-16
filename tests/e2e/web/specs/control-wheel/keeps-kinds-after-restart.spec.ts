import { afterEach, describe, expect, it } from 'vitest';
import { WebControlWheelPage } from '../../pages/WebControlWheelPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { savedLocationOf, WebApp } from '../../support/WebApp';

describe('Workspace kinds after a restart', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('state survives a restart', async () => {
    app = await WebApp.launch();
    let mainWindow = new WebMainWindowPage(app.page);
    let controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await controlWheel.open();
    await controlWheel.openKindSettings();
    await controlWheel.setKindEnabled('Notes', true);
    await controlWheel.press('Escape');
    await controlWheel.chooseSegment('Notes');
    await controlWheel.waitUntilClosed();
    await mainWindow.pressShortcut('Ctrl+,');
    const dialog = app.page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.locator('select#setting-wheelDock').selectOption('bottomInlineStart');
    await dialog.locator('button[aria-pressed]').click();
    await mainWindow.pressShortcut('Ctrl+Shift+J');
    await expect
      .poll(async () => (await app.savedState())?.shortcutOverrides?.toggleControlWheel?.length)
      .toBe(3);

    app = await app.restart();
    mainWindow = new WebMainWindowPage(app.page);
    controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await controlWheel.open('Ctrl+Shift+J');

    expect(await controlWheel.checkedSegmentName()).toBe('Notes');
    const savedState = await app.savedState();
    expect(savedState?.workspaceKinds).toEqual({
      enabledKindIds: ['markdownViewer', 'notes'],
      activeKindId: 'notes',
    });
    expect(savedState?.view?.wheelDock).toBe('bottomInlineStart');
    expect(savedState?.shortcutOverrides).toEqual({ toggleControlWheel: ['ctrl', 'shift', 'J'] });
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('a state saved before kinds existed keeps its tabs and favourites and starts with Markdown viewer only', async () => {
    const location = savedLocationOf('getting-started.md');
    app = await WebApp.launch({
      storedDocumentFileNames: ['getting-started.md'],
      savedState: {
        schemaVersion: 1,
        tabs: { tabs: [{ location, isPinned: false, scrollRatio: 0 }], activeKey: location.canonicalKey },
        recentFiles: [],
        favourites: [{ location, kind: 'file' }],
        favouriteGroups: [],
        explorerFolders: [],
      },
    });
    const mainWindow = new WebMainWindowPage(app.page);
    const controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForTabs(['getting-started.md']);
    await mainWindow.waitForFavourites(['getting-started.md']);
    await controlWheel.open();

    expect(await controlWheel.segmentNames()).toEqual(['Markdown viewer']);
  });
});
