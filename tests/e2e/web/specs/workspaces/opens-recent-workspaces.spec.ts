import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('opening recent workspaces', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['release-notes.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(['release-notes.md']);
    await mainWindow.runCommandFromPalette('New Workspace…');
    const dialog = app.page.getByRole('dialog');
    await dialog.locator('input#workspace-name').fill('Handbook');
    await dialog.locator('label', { hasText: 'Choose a folder' }).click();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await mainWindow.waitForTabs([]);
  });

  afterEach(async () => {
    await app.quit();
  });

  it('Ctrl+Alt+W switches workspace', async () => {
    await mainWindow.pressShortcut('Ctrl+Alt+W');
    const filter = app.page.getByRole('dialog').getByRole('combobox');
    await filter.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await filter.fill('Def');
    await mainWindow.pressShortcut('Enter');

    await mainWindow.waitForTabs(['release-notes.md']);
    await expect.poll(() => app.windowTitle()).toBe('release-notes.md - Default - MDX');
  });

  it('the start page opens a recent workspace', async () => {
    const workspaces = app.page.locator('section[aria-labelledby="start-page-workspaces"]');
    await workspaces.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await workspaces.getByRole('button', { name: 'Default', exact: true }).click();

    await mainWindow.waitForTabs(['release-notes.md']);
  });

  it('the side bar header names the workspace and opens the switcher', async () => {
    const header = app.page.locator('button[aria-label^="Switch Workspace, now showing Handbook"]');
    await header.waitFor();

    await header.click();

    await app.page.getByRole('dialog').getByRole('combobox').waitFor();
    await expect.poll(() => app.windowTitle()).toBe('Handbook - MDX');
  });
});
