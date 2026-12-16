import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('keyboard shortcuts', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('opens with F1 and narrows the list to the shortcuts matching the search', async () => {
    app = await WebApp.launch();
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();

    await mainWindow.pressShortcut('F1');
    const dialog = app.page.getByRole('dialog');
    await dialog.locator('input[type="search"]').fill('reopen closed');

    await expect.poll(() => dialog.locator('tbody tr').count()).toBe(1);
    expect(await dialog.locator('tbody tr').innerText()).toContain('Ctrl+Shift+T');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
