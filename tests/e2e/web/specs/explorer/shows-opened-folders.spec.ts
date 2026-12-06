import type { Page } from 'playwright-core';
import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const FIXTURE_ENTRIES = [
  'extended-syntax.md',
  'getting-started.md',
  'gfm-showcase.md',
  'math.md',
  'README.md',
  'release-notes.md',
  'script-in-document.md',
];
const FAVOURITES_RESIZER = '[role="separator"][aria-label="Resize Favourites"]';

describe('the Explorer', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  async function launch(options: Parameters<typeof WebApp.launch>[0] = {}): Promise<void> {
    app = await WebApp.launch(options);
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
  }

  async function slotHeight(): Promise<number> {
    return app.page.evaluate(
      () => document.querySelector('.section-slot')?.getBoundingClientRect().height ?? 0,
    );
  }

  async function focusFavouritesResizer(): Promise<void> {
    await app.page.locator(FAVOURITES_RESIZER).focus();
  }

  afterEach(async () => {
    await app.quit();
  });

  it('shows a folder opened earlier, expanded, with its Markdown documents', async () => {
    await launch({ showsDocumentsFolder: true });

    await mainWindow.waitForExplorerFolderEntries('documents', FIXTURE_ENTRIES);

    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('lists documents added to an opened folder by other programs', async () => {
    await launch({ showsDocumentsFolder: true });
    await mainWindow.waitForExplorerFolderEntries('documents', FIXTURE_ENTRIES);

    await app.writeDocument('added-later.md', '# Added later\n');
    await app.setDocumentsFolderContents(['added-later.md', ...FIXTURE_ENTRIES]);
    await app.reportDocumentsFolderChange();

    await mainWindow.waitForExplorerFolderEntries('documents', ['added-later.md', ...FIXTURE_ENTRIES]);
  });

  it('keeps a collapsed section collapsed after a restart', async () => {
    await launch();
    await mainWindow.toggleExplorerSection('recentFiles.title');
    await expect
      .poll(async () => (await app.savedState())?.view?.collapsedExplorerSections)
      .toContain('recentFiles');

    app = await app.restart();
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();

    expect(await mainWindow.isExplorerSectionExpanded('recentFiles.title')).toBe(false);
    expect(await mainWindow.isExplorerSectionExpanded('favourites.sidebar.title')).toBe(true);
  });

  it('keeps a section at the height it was resized to after a restart', async () => {
    await launch();
    const heightBefore = await slotHeight();
    await focusFavouritesResizer();
    const keyPresses = 6;
    for (let press = 0; press < keyPresses; press += 1) await mainWindow.pressShortcut('ArrowDown');
    await expect
      .poll(async () => (await app.savedState())?.view?.explorerSectionHeights?.favourites ?? 0)
      .toBeGreaterThan(0);
    const savedHeight = (await app.savedState())?.view?.explorerSectionHeights?.favourites ?? 0;

    app = await app.restart();
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();

    expect(Math.round(await slotHeight())).toBe(savedHeight);
    expect(savedHeight).not.toBe(Math.round(heightBefore));
  });

  describe('in a contrast theme', () => {
    async function systemColours(): Promise<{ highlight: string; canvasText: string }> {
      return app.page.evaluate(() => {
        const swatch = document.createElement('div');
        swatch.style.backgroundColor = 'Highlight';
        swatch.style.color = 'CanvasText';
        document.body.append(swatch);
        const { backgroundColor, color } = getComputedStyle(swatch);
        swatch.remove();
        return { highlight: backgroundColor, canvasText: color };
      });
    }

    const resizerLineColour = (page: Page) => () =>
      page.evaluate((selector) => {
        const resizer = document.querySelector(selector);
        if (!resizer) throw new Error('the Favourites section has no resizer');
        return getComputedStyle(resizer, '::before').backgroundColor;
      }, FAVOURITES_RESIZER);

    it('shows the section resizer and its keyboard focus in a contrast theme', async () => {
      await launch({ forcedColors: 'active' });
      const colours = await systemColours();

      await expect.poll(resizerLineColour(app.page)).toBe(colours.canvasText);
      await focusFavouritesResizer();
      await expect.poll(resizerLineColour(app.page)).toBe(colours.highlight);
    });

    it('draws the lines between sections in the system text colour in a contrast theme', async () => {
      await launch({ forcedColors: 'active' });

      await mainWindow.toggleExplorerSection('favourites.sidebar.title');
      await expect.poll(() => mainWindow.isExplorerSectionExpanded('favourites.sidebar.title')).toBe(false);

      const colours = await app.page.evaluate(() => {
        const dividers = [...document.querySelectorAll('nav .section-divider')];
        const textSwatch = document.createElement('div');
        textSwatch.style.backgroundColor = 'CanvasText';
        document.body.append(textSwatch);
        const canvasText = getComputedStyle(textSwatch).backgroundColor;
        textSwatch.remove();
        return { dividers: dividers.map((divider) => getComputedStyle(divider).backgroundColor), canvasText };
      });
      expect(colours.dividers).not.toHaveLength(0);
      for (const dividerColour of colours.dividers) expect(dividerColour).toBe(colours.canvasText);
    });
  });
});
