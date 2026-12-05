import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { DevTools, devToolsBrowserArguments, freeDevToolsPort } from '../../support/DevTools';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('switching workspaces', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace, documentFileNames: ['release-notes.md'] });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForTabs(['release-notes.md']);
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  async function runFromPalette(label: string): Promise<void> {
    await mainWindow.searchInCommandPalette(`>${label}`);
    await mainWindow.waitForCommandPaletteOption(label);
    await mainWindow.pressShortcut('Enter');
  }

  it('create a workspace from the palette, switch to it and back', async () => {
    await runFromPalette('New Workspace…');
    const name = app.browser.$('[role="dialog"] input#workspace-name');
    await name.waitForDisplayed();
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
    await name.setValue('Handbook');
    await app.browser.$('[role="dialog"]').$('label*=Choose a folder').click();
    await app.browser.$('[role="dialog"]').$('button=Create').click();

    await mainWindow.waitForTabs([]);
    await runFromPalette('Workspace: Default');
    await mainWindow.waitForTabs(['release-notes.md']);
    await runFromPalette('Workspace: Handbook');

    await mainWindow.waitForTabs([]);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('create a workspace with an icon and colour', async () => {
    for (const theme of [
      { id: 'light', label: 'Light' },
      { id: 'highContrast', label: 'High Contrast' },
    ]) {
      await runFromPalette(`Theme: ${theme.label}`);
      await app.browser.waitUntil(async () =>
        app.browser.execute((id) => document.documentElement.dataset.theme === id, theme.id),
      );
      await runFromPalette('New Workspace…');
      const dialog = app.browser.$('[role="dialog"]');
      const name = dialog.$('input#workspace-name');
      await name.waitForDisplayed();
      const workspaceName = `${theme.label} handbook`;

      await name.setValue(workspaceName);
      await dialog.$('input[name="workspace-icon"][value="book"]').click();
      await dialog.$('input[name="workspace-colour"][value="blue"]').click();

      const preview = dialog.$('[role="group"][aria-label="Preview"]');
      expect(await preview.getText(), theme.label).toContain(workspaceName);
      expect(await preview.getText(), theme.label).toContain(
        'Markdown viewer - folders, recent files, favourites and tabs',
      );
      expect(await findAccessibilityViolations(app.browser), theme.label).toEqual([]);

      await dialog.$('label*=Choose a folder').click();
      await dialog.$('button=Create').click();
      await mainWindow.waitForTabs([]);
      await runFromPalette('Workspace: Default');
      await mainWindow.waitForTabs(['release-notes.md']);
      await mainWindow.searchInCommandPalette(`>Workspace: ${workspaceName}`);
      await mainWindow.waitForCommandPaletteOption(`Workspace: ${workspaceName}`);
      await mainWindow.pressShortcut('Escape');
    }
  });

  it('restart restores the second workspace with its tabs', async () => {
    await runFromPalette('New Workspace…');
    const name = app.browser.$('[role="dialog"] input#workspace-name');
    await name.waitForDisplayed();
    await name.setValue('Handbook');
    await app.browser.$('[role="dialog"]').$('label*=Choose a folder').click();
    await app.browser.$('[role="dialog"]').$('button=Create').click();
    await mainWindow.waitForTabs([]);
    await app.quit();

    app = await DesktopApp.launch({ workspace, documentFileNames: ['getting-started.md'] });
    mainWindow = new MainWindowPage(app.browser);

    await mainWindow.waitForTabs(['getting-started.md']);
    await runFromPalette('Workspace: Default');
    await mainWindow.waitForTabs(['release-notes.md']);
  });

  it('keeps the matched letters of the chosen workspace readable in the dark theme', async () => {
    await runFromPalette('Theme: Dark');
    await app.browser.waitUntil(async () =>
      app.browser.execute(() => document.documentElement.dataset.theme === 'dark'),
    );

    await mainWindow.pressShortcut('Ctrl+Alt+W');
    const filter = app.browser.$('input[aria-label="Filter workspaces"]');
    await filter.waitForDisplayed();
    await filter.setValue('def');

    await app.browser.$('[role="option"][aria-selected="true"] mark').waitForExist();
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('fills the chosen workspace with the system highlight in a contrast theme', async () => {
    await app.quit();
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: ['release-notes.md'],
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const devTools = await DevTools.connect(port);
    try {
      mainWindow = new MainWindowPage(app.browser);
      await mainWindow.waitForTabs(['release-notes.md']);
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      await mainWindow.pressShortcut('Ctrl+Alt+W');
      await app.browser.$('input[aria-label="Filter workspaces"]').waitForDisplayed();
      await app.browser.$('[role="option"][aria-selected="true"]').waitForExist();

      const fills = await app.browser.execute(() => {
        const chosenOption = document.querySelector('[role="option"][aria-selected="true"]');
        if (!chosenOption) throw new Error('no workspace is chosen');
        const highlightSwatch = document.createElement('div');
        highlightSwatch.style.backgroundColor = 'Highlight';
        document.body.append(highlightSwatch);
        const highlight = getComputedStyle(highlightSwatch).backgroundColor;
        highlightSwatch.remove();
        return { chosenOption: getComputedStyle(chosenOption).backgroundColor, highlight };
      });
      expect(fills.chosenOption).toBe(fills.highlight);
    } finally {
      devTools.close();
    }
  });

  it('keeps the workspace colours in a contrast theme', async () => {
    await app.quit();
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: ['release-notes.md'],
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const devTools = await DevTools.connect(port);
    try {
      mainWindow = new MainWindowPage(app.browser);
      await mainWindow.waitForTabs(['release-notes.md']);
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      await runFromPalette('New Workspace…');
      const dialog = app.browser.$('[role="dialog"]');
      await dialog.$('input#workspace-name').waitForDisplayed();
      const dialogSwatches = await swatchColoursIn('[role="dialog"]');
      await dialog.$('input#workspace-name').setValue('Handbook');
      await dialog.$('input[name="workspace-colour"][value="blue"]').click();
      await dialog.$('label*=Choose a folder').click();
      await dialog.$('button=Create').click();
      await mainWindow.waitForTabs([]);
      const handbookHeaderButton = 'button[aria-label^="Switch Workspace, now showing Handbook"]';
      await app.browser.$(handbookHeaderButton).waitForExist();
      const headerSwatches = await swatchColoursIn(handbookHeaderButton);
      await runFromPalette('Workspace: Default');
      await mainWindow.waitForTabs(['release-notes.md']);
      await mainWindow.pressShortcut('Ctrl+Alt+W');
      await app.browser.$('[role="option"][aria-selected="false"]').waitForExist();
      const switcherSwatches = await swatchColoursIn('[role="option"][aria-selected="false"]');
      await mainWindow.pressShortcut('ArrowDown');
      const highlightedOption = '[role="option"][aria-selected="true"]';
      await app.browser.$(`${highlightedOption} .swatch`).waitForExist();
      const highlightedSwatches = await swatchColoursIn(highlightedOption);

      const swatchesByPlace = [
        ['new workspace dialog', dialogSwatches],
        ['header button', headerSwatches],
        ['switcher', switcherSwatches],
        ['highlighted switcher option', highlightedSwatches],
      ] as const;
      for (const [place, swatches] of swatchesByPlace) {
        expect(swatches.length, place).toBeGreaterThan(0);
        expect(
          swatches.map((swatch) => swatch.painted),
          place,
        ).toEqual(swatches.map((swatch) => swatch.chosen));
        expect(
          swatches.map((swatch) => swatch.ring),
          `${place} ring`,
        ).toEqual(swatches.map((swatch) => `solid ${swatch.textColour}`));
      }
    } finally {
      devTools.close();
    }
  });

  /**
   * The colour each swatch paints, beside the colour it was given, which forced colours would replace,
   * and its ring beside the colour of the text next to it.
   */
  async function swatchColoursIn(
    scopeSelector: string,
  ): Promise<{ painted: string; chosen: string; ring: string; textColour: string }[]> {
    return app.browser.execute(
      (scope) =>
        [...document.querySelectorAll<HTMLElement>(`${scope} .swatch`)].map((swatch) => {
          const unforcedProbe = document.createElement('span');
          unforcedProbe.style.forcedColorAdjust = 'none';
          unforcedProbe.style.background = swatch.style.background;
          document.body.append(unforcedProbe);
          const chosen = getComputedStyle(unforcedProbe).backgroundColor;
          unforcedProbe.remove();
          const swatchStyle = getComputedStyle(swatch);
          return {
            painted: swatchStyle.backgroundColor,
            chosen,
            ring: `${swatchStyle.outlineStyle} ${swatchStyle.outlineColor}`,
            textColour: getComputedStyle(swatch.parentElement ?? swatch).color,
          };
        }),
      scopeSelector,
    );
  }
});
