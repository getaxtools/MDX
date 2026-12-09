import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { WebApp, type WebLaunchOptions } from '../../support/WebApp';

describe('managing favourites and recent files', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launch(options: WebLaunchOptions): Promise<void> {
    app = await WebApp.launch(options);
    mainWindow = new WebMainWindowPage(app.page);
  }

  async function starDocuments(fileNames: readonly string[]) {
    await launch({ documentFileNames: fileNames });
    await mainWindow.waitForTabs(fileNames);
    for (const fileName of fileNames) {
      await mainWindow.activateTab(fileName);
      await mainWindow.waitForActiveTab(fileName);
      await mainWindow.toggleFavourite();
    }
    await mainWindow.waitForFavourites(fileNames);
  }

  async function focus(sectionTitleKey: 'favourites.sidebar.title' | 'recentFiles.title', name: string) {
    await mainWindow.treeItem(sectionTitleKey, name).first().focus();
  }

  async function openRecentFileMenu(): Promise<void> {
    await mainWindow.openContextMenuOn(mainWindow.treeItem('recentFiles.title', 'getting-started.md'));
    await expect
      .poll(() => app.page.evaluate(() => document.activeElement?.getAttribute('role')))
      .toBe('menuitem');
  }

  it('renames a favourite with F2', async () => {
    await starDocuments(['getting-started.md']);
    await focus('favourites.sidebar.title', 'getting-started.md');

    await mainWindow.pressShortcut('F2');
    const nameInput = app.page.locator('nav input');
    await nameInput.waitFor();
    await nameInput.fill('Team guide');
    await mainWindow.pressShortcut('Enter');

    await mainWindow.waitForFavourites(['Team guide']);
  });

  it('moves a favourite down with Alt+Down', async () => {
    await starDocuments(['getting-started.md', 'release-notes.md']);
    await focus('favourites.sidebar.title', 'getting-started.md');

    await mainWindow.pressShortcut('Alt+ArrowDown');

    await mainWindow.waitForFavourites(['release-notes.md', 'getting-started.md']);
  });

  it('puts a favourite into a new group', async () => {
    await starDocuments(['getting-started.md']);

    await app.page.locator('button[aria-label="Favourites actions"]').click();
    await mainWindow.chooseMenuItem('favourites.group.new');
    const groupNameInput = app.page.locator('nav input');
    await groupNameInput.waitFor();
    await groupNameInput.fill('Work');
    await mainWindow.pressShortcut('Enter');
    await mainWindow.openContextMenuOn(mainWindow.treeItem('favourites.sidebar.title', 'getting-started.md'));
    await mainWindow.chooseMenuItem('favourites.group.moveTo', { name: 'Work' });

    await mainWindow.waitForFavourites(['Work', 'getting-started.md']);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('marks a favourite whose file was deleted, without removing it', async () => {
    await starDocuments(['getting-started.md', 'release-notes.md']);

    await app.deleteDocument('release-notes.md');
    await app.reportChange('release-notes.md');

    await mainWindow.waitForFavourites(['getting-started.md', 'release-notes.md (not found)']);
  });

  it('pins, removes and clears recent files from their context menu', async () => {
    await launch({ documentFileNames: ['getting-started.md', 'release-notes.md', 'math.md'] });
    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md', 'math.md']);

    await mainWindow.openContextMenuOn(mainWindow.treeItem('recentFiles.title', 'getting-started.md'));
    await mainWindow.chooseMenuItem('recentFiles.pin');
    await mainWindow.openContextMenuOn(mainWindow.treeItem('recentFiles.title', 'math.md'));
    await mainWindow.chooseMenuItem('recentFiles.remove');
    await expect.poll(async () => await mainWindow.recentFileNames()).not.toContain('math.md');
    await mainWindow.openContextMenuOn(mainWindow.treeItem('recentFiles.title', 'release-notes.md'));
    await mainWindow.chooseMenuItem('recentFiles.clearUnpinned');

    await expect.poll(async () => (await mainWindow.recentFileNames()).length).toBe(1);
    expect(await mainWindow.recentFileNames()).toEqual(['getting-started.md 📌']);
  });

  it('moves on with the arrow keys from the menu item under the pointer', async () => {
    await launch({ documentFileNames: ['getting-started.md'] });
    await mainWindow.waitForTabs(['getting-started.md']);
    await openRecentFileMenu();

    await app.page.locator('[role="menu"] button:nth-of-type(2)').hover();
    await mainWindow.pressShortcut('ArrowUp');

    const menu = await app.page.evaluate(() => {
      const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];
      return {
        filledItemCount: items.filter((item) => getComputedStyle(item).backgroundColor !== 'rgba(0, 0, 0, 0)')
          .length,
        focusedItemIndex: items.findIndex((item) => item === document.activeElement),
      };
    });
    expect(menu).toEqual({ filledItemCount: 1, focusedItemIndex: 0 });
  });

  it('fills the focused menu item with the system highlight in a contrast theme', async () => {
    await launch({ documentFileNames: ['getting-started.md'], forcedColors: 'active' });
    await mainWindow.waitForTabs(['getting-started.md']);

    await openRecentFileMenu();

    await waitForSystemHighlightFill(app.page.locator('[role="menuitem"]:focus'));
  });

  it('draws the menu separators in the system text colour in a contrast theme', async () => {
    await launch({ documentFileNames: ['getting-started.md'], forcedColors: 'active' });
    await mainWindow.waitForTabs(['getting-started.md']);
    await openRecentFileMenu();

    const colours = await app.page.evaluate(() => {
      const separators = [...document.querySelectorAll('[role="menu"] [role="separator"]')];
      const textSwatch = document.createElement('div');
      textSwatch.style.backgroundColor = 'CanvasText';
      document.body.append(textSwatch);
      const canvasText = getComputedStyle(textSwatch).backgroundColor;
      textSwatch.remove();
      return {
        separators: separators.map((separator) => getComputedStyle(separator).backgroundColor),
        canvasText,
      };
    });
    expect(colours.separators).not.toHaveLength(0);
    for (const separatorColour of colours.separators) expect(separatorColour).toBe(colours.canvasText);
  });

  it('adds a folder opened in the Explorer to the favourites', async () => {
    await launch({ showsDocumentsFolder: true });

    await mainWindow.openContextMenuOn(mainWindow.treeItem('explorer.folders.title', 'documents'));
    await mainWindow.chooseMenuItem('explorer.folders.addToFavourites');

    await mainWindow.waitForFavourites(['documents']);
  });
});
