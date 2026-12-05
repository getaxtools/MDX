import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { DevTools, devToolsBrowserArguments, freeDevToolsPort } from '../../support/DevTools';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const FIXTURE_ENTRIES = [
  'extended-syntax.md',
  'getting-started.md',
  'gfm-showcase.md',
  'math.md',
  'README.md',
  'release-notes.md',
  'script-in-document.md',
];

describe('the Explorer', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp | undefined;

  beforeEach(() => {
    workspace = TestWorkspace.create();
  });

  afterEach(async () => {
    await app?.quit();
    workspace.remove();
  });

  it('shows a folder opened earlier, expanded, with its Markdown documents', async () => {
    workspace.saveDocumentsFolder({ inExplorer: true });
    app = await DesktopApp.launch({ workspace });
    const mainWindow = new MainWindowPage(app.browser);

    await mainWindow.waitForExplorerFolderEntries('documents', FIXTURE_ENTRIES);

    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('lists documents added to an opened folder by other programs', async () => {
    workspace.saveDocumentsFolder({ inExplorer: true });
    app = await DesktopApp.launch({ workspace });
    const mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForExplorerFolderEntries('documents', FIXTURE_ENTRIES);

    writeFileSync(workspace.documentPath('added-later.md'), '# Added later\n');

    await mainWindow.waitForExplorerFolderEntries('documents', ['added-later.md', ...FIXTURE_ENTRIES]);
  });

  it('keeps a collapsed section collapsed after a restart', async () => {
    app = await DesktopApp.launch({ workspace });
    await new MainWindowPage(app.browser).toggleExplorerSection('recentFiles.title');
    await app.browser.waitUntil(
      () => workspace.savedCollapsedExplorerSections()?.includes('recentFiles') === true,
    );
    await app.quit();

    app = await DesktopApp.launch({ workspace });
    const mainWindow = new MainWindowPage(app.browser);

    expect(await mainWindow.isExplorerSectionExpanded('recentFiles.title')).toBe(false);
    expect(await mainWindow.isExplorerSectionExpanded('favourites.sidebar.title')).toBe(true);
  });

  it('keeps a section at the height it was resized to after a restart', async () => {
    app = await DesktopApp.launch({ workspace });
    const firstRun = new MainWindowPage(app.browser);
    await firstRun.emptyStateText();
    const splitter = app.browser.$('[role="separator"][aria-label="Resize Favourites"]');
    await app.browser.execute(
      (element) => {
        element.focus();
      },
      await splitter.getElement(),
    );
    const keyPresses = 6;
    for (let press = 0; press < keyPresses; press += 1) await firstRun.pressShortcut('ArrowDown');
    await app.browser.waitUntil(() => (workspace.savedSectionHeightOf('favourites') ?? 0) > 0);
    const savedHeight = workspace.savedSectionHeightOf('favourites') ?? 0;
    await app.quit();

    app = await DesktopApp.launch({ workspace });
    await new MainWindowPage(app.browser).emptyStateText();

    const slotHeight = await app.browser.execute(
      () => document.querySelector('.section-slot')?.getBoundingClientRect().height ?? 0,
    );
    expect(Math.round(slotHeight)).toBe(savedHeight);
  });

  it('shows the section resizer and its keyboard focus in a contrast theme', async () => {
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const { browser } = app;
    const mainWindow = new MainWindowPage(browser);
    const devTools = await DevTools.connect(port);
    try {
      await mainWindow.emptyStateText();
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });
      const systemColours = await browser.execute(() => {
        const swatch = document.createElement('div');
        swatch.style.backgroundColor = 'Highlight';
        swatch.style.color = 'CanvasText';
        document.body.append(swatch);
        const { backgroundColor, color } = getComputedStyle(swatch);
        swatch.remove();
        return { highlight: backgroundColor, canvasText: color };
      });
      const resizerLineColour = () =>
        browser.execute(() => {
          const resizer = document.querySelector('[role="separator"][aria-label="Resize Favourites"]');
          if (!resizer) throw new Error('the Favourites section has no resizer');
          return getComputedStyle(resizer, '::before').backgroundColor;
        });

      await expect.poll(resizerLineColour).toBe(systemColours.canvasText);
      const splitter = browser.$('[role="separator"][aria-label="Resize Favourites"]');
      await browser.execute(
        (element) => {
          element.focus();
        },
        await splitter.getElement(),
      );
      await expect.poll(resizerLineColour).toBe(systemColours.highlight);
    } finally {
      devTools.close();
    }
  });

  it('draws the lines between sections in the system text colour in a contrast theme', async () => {
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const { browser } = app;
    const mainWindow = new MainWindowPage(browser);
    const devTools = await DevTools.connect(port);
    try {
      await mainWindow.emptyStateText();
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      await mainWindow.toggleExplorerSection('favourites.sidebar.title');
      await browser.waitUntil(
        async () => !(await mainWindow.isExplorerSectionExpanded('favourites.sidebar.title')),
      );

      const colours = await browser.execute(() => {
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
    } finally {
      devTools.close();
    }
  });
});
