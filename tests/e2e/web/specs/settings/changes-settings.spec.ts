import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { WebApp } from '../../support/WebApp';

describe('Settings', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launchEmpty(): Promise<void> {
    app = await WebApp.launch();
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
  }

  async function openSettings() {
    await mainWindow.pressShortcut('Ctrl+,');
    const dialog = app.page.getByRole('dialog');
    await dialog.waitFor();
    return dialog;
  }

  it('opens with Ctrl+, and applies a chosen typography and theme at once', async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Getting started');

    const dialog = await openSettings();
    await dialog.locator('select#setting-typography').selectOption('academic');
    await dialog.locator('select#setting-theme').selectOption('dark');

    await expect
      .poll(() => app.page.locator('main article').getAttribute('data-typography'))
      .toBe('academic');
    await expect.poll(() => app.page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('narrows the settings to the ones matching the search', async () => {
    await launchEmpty();
    const dialog = await openSettings();

    await dialog.locator('input[type="search"]').fill('status bar encoding');

    await expect.poll(() => dialog.locator('.setting').count()).toBe(1);
    expect(await dialog.locator('input#setting-statusBar').count()).toBe(1);
  });

  it('fills the change button with the system highlight while it records keys in a contrast theme', async () => {
    await launchEmpty();
    await app.page.emulateMedia({ forcedColors: 'active' });
    const dialog = await openSettings();
    await dialog.locator('input[type="search"]').fill('Show Control Wheel');
    const shortcutRow = dialog.locator('[aria-labelledby="setting-controlWheelShortcut-label"]');

    await shortcutRow.locator('button[aria-pressed]').click();

    await waitForSystemHighlightFill(shortcutRow.locator('button[aria-pressed="true"]'));
  });
});
