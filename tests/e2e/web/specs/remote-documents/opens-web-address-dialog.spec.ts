import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('Open web address', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('previews the raw address of a repository page and passes the accessibility check', async () => {
    app = await WebApp.launch();
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();

    await mainWindow.runCommandFromPalette('Open Web Address…', 'web address');

    const dialog = app.page.getByRole('dialog', { name: 'Open Web Address' });
    await dialog.waitFor();
    await dialog
      .getByRole('textbox', { name: 'Web address' })
      .fill('https://github.com/owner/repo/blob/main/README.md');
    const preview = dialog.getByTestId('web-address-preview');
    await preview.waitFor();
    expect(await preview.innerText()).toBe('Will open https://github.com/owner/repo/raw/main/README.md');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
