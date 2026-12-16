import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('per-workspace settings', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch();
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
  });

  afterEach(async () => {
    await app.quit();
  });

  /** The system theme shows as no theme attribute at all. */
  async function shownTheme(): Promise<string> {
    return app.page.evaluate(() => document.documentElement.dataset.theme ?? 'system');
  }

  async function switchTo(name: string): Promise<void> {
    await mainWindow.pressShortcut('Ctrl+Alt+W');
    await app.page.getByRole('dialog').getByRole('combobox').fill(name);
    await mainWindow.pressShortcut('Enter');
  }

  it('a dark theme override follows the workspace on switch', async () => {
    await mainWindow.runCommandFromPalette('New Workspace…');
    const dialog = app.page.getByRole('dialog');
    await dialog.locator('input#workspace-name').fill('Reading');
    await dialog.locator('label', { hasText: 'Choose a folder' }).click();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect.poll(() => app.windowTitle()).toBe('Reading - MDX');

    await mainWindow.pressShortcut('Ctrl+,');
    await app.page.locator('select#setting-theme-scope').selectOption('workspace');
    await app.page.locator('select#setting-theme').selectOption('dark');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Escape');
    await expect.poll(shownTheme).toBe('dark');

    await switchTo('Default');
    await expect.poll(shownTheme).toBe('system');
    await switchTo('Reading');

    await expect.poll(shownTheme).toBe('dark');
  });
});
