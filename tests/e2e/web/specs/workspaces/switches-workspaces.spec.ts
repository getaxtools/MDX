import type { Page } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { WebApp, type WebLaunchOptions } from '../../support/WebApp';

describe('switching workspaces', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  async function launch(options: WebLaunchOptions = {}): Promise<void> {
    app = await WebApp.launch({ documentFileNames: ['release-notes.md'], ...options });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(['release-notes.md']);
  }

  afterEach(async () => {
    await app.quit();
  });

  async function createWorkspace(name: string, { colour }: { colour?: string } = {}): Promise<void> {
    await mainWindow.runCommandFromPalette('New Workspace…');
    const dialog = app.page.getByRole('dialog');
    await dialog.locator('input#workspace-name').fill(name);
    if (colour) await dialog.locator(`input[name="workspace-colour"][value="${colour}"]`).click();
    await dialog.locator('label', { hasText: 'Choose a folder' }).click();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await mainWindow.waitForTabs([]);
  }

  describe('with the default theme', () => {
    beforeEach(async () => {
      await launch();
    });

    it('create a workspace from the palette, switch to it and back', async () => {
      await mainWindow.runCommandFromPalette('New Workspace…');
      const name = app.page.locator('[role="dialog"] input#workspace-name');
      await name.waitFor();
      expect(await findAccessibilityViolations(app.page)).toEqual([]);
      await name.fill('Handbook');
      const dialog = app.page.getByRole('dialog');
      await dialog.locator('label', { hasText: 'Choose a folder' }).click();
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();

      await mainWindow.waitForTabs([]);
      await mainWindow.runCommandFromPalette('Workspace: Default');
      await mainWindow.waitForTabs(['release-notes.md']);
      await mainWindow.runCommandFromPalette('Workspace: Handbook');

      await mainWindow.waitForTabs([]);
      expect(await findAccessibilityViolations(app.page)).toEqual([]);
    });

    it('create a workspace with an icon and colour', async () => {
      for (const theme of [
        { id: 'light', label: 'Light' },
        { id: 'highContrast', label: 'High Contrast' },
      ]) {
        await mainWindow.chooseTheme(theme.label, theme.id);
        await mainWindow.runCommandFromPalette('New Workspace…');
        const dialog = app.page.getByRole('dialog');
        const name = dialog.locator('input#workspace-name');
        await name.waitFor();
        const workspaceName = `${theme.label} handbook`;

        await name.fill(workspaceName);
        await dialog.locator('input[name="workspace-icon"][value="book"]').click();
        await dialog.locator('input[name="workspace-colour"][value="blue"]').click();

        const preview = dialog.locator('[role="group"][aria-label="Preview"]');
        expect(await preview.innerText(), theme.label).toContain(workspaceName);
        expect(await preview.innerText(), theme.label).toContain(
          'Markdown viewer - folders, recent files, favourites and tabs',
        );
        expect(await findAccessibilityViolations(app.page), theme.label).toEqual([]);

        await dialog.locator('label', { hasText: 'Choose a folder' }).click();
        await dialog.getByRole('button', { name: 'Create', exact: true }).click();
        await mainWindow.waitForTabs([]);
        await mainWindow.runCommandFromPalette('Workspace: Default');
        await mainWindow.waitForTabs(['release-notes.md']);
        await mainWindow.waitForPaletteCommand(`Workspace: ${workspaceName}`);
      }
    });

    it('restart restores the second workspace with its tabs', async () => {
      await createWorkspace('Handbook');

      app = await app.restart({ documentFileNames: ['getting-started.md'] });
      mainWindow = new WebMainWindowPage(app.page);

      await mainWindow.waitForTabs(['getting-started.md']);
      await mainWindow.runCommandFromPalette('Workspace: Default');
      await mainWindow.waitForTabs(['release-notes.md']);
    });

    it('keeps the matched letters of the chosen workspace readable in the dark theme', async () => {
      await mainWindow.chooseTheme('Dark', 'dark');

      await mainWindow.pressShortcut('Ctrl+Alt+W');
      const filter = app.page.getByRole('combobox', { name: 'Filter workspaces' });
      await filter.waitFor();
      await filter.fill('def');

      await app.page.locator('[role="option"][aria-selected="true"] mark').waitFor();
      expect(await findAccessibilityViolations(app.page)).toEqual([]);
    });
  });

  describe('in a contrast theme', () => {
    beforeEach(async () => {
      await launch({ forcedColors: 'active' });
    });

    it('fills the chosen workspace with the system highlight in a contrast theme', async () => {
      await mainWindow.pressShortcut('Ctrl+Alt+W');
      await app.page.getByRole('combobox', { name: 'Filter workspaces' }).waitFor();
      const chosenOption = app.page.locator('[role="option"][aria-selected="true"]');
      await chosenOption.waitFor();

      await waitForSystemHighlightFill(chosenOption);
    });

    it('keeps the workspace colours in a contrast theme', async () => {
      await mainWindow.runCommandFromPalette('New Workspace…');
      const dialog = app.page.getByRole('dialog');
      await dialog.locator('input#workspace-name').waitFor();
      const dialogSwatches = await swatchColoursIn(app.page, '[role="dialog"]');
      await dialog.locator('input#workspace-name').fill('Handbook');
      await dialog.locator('input[name="workspace-colour"][value="blue"]').click();
      await dialog.locator('label', { hasText: 'Choose a folder' }).click();
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();
      await mainWindow.waitForTabs([]);
      const handbookHeaderButton = 'button[aria-label^="Switch Workspace, now showing Handbook"]';
      await app.page.locator(handbookHeaderButton).waitFor();
      const headerSwatches = await swatchColoursIn(app.page, handbookHeaderButton);
      await mainWindow.runCommandFromPalette('Workspace: Default');
      await mainWindow.waitForTabs(['release-notes.md']);
      await mainWindow.pressShortcut('Ctrl+Alt+W');
      await app.page.locator('[role="option"][aria-selected="false"]').first().waitFor();
      const switcherSwatches = await swatchColoursIn(app.page, '[role="option"][aria-selected="false"]');
      await mainWindow.pressShortcut('ArrowDown');
      const highlightedOption = '[role="option"][aria-selected="true"]';
      await app.page.locator(`${highlightedOption} .swatch`).waitFor();
      const highlightedSwatches = await swatchColoursIn(app.page, highlightedOption);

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
    });
  });
});

/**
 * The colour each swatch paints, beside the colour it was given, which forced colours would replace,
 * and its ring beside the colour of the text next to it.
 */
async function swatchColoursIn(
  page: Page,
  scopeSelector: string,
): Promise<{ painted: string; chosen: string; ring: string; textColour: string }[]> {
  return page.evaluate(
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
