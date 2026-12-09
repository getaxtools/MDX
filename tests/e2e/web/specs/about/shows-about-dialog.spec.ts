import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('About', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('shows the version, the privacy promise and the feature list', async () => {
    app = await WebApp.launch();
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();

    await mainWindow.runCommandFromPalette('About MDX', 'about');

    const dialog = app.page.getByRole('dialog');
    await dialog.waitFor();
    const text = await dialog.innerText();
    expect(text).toMatch(/Version \d+\.\d+\.\d+/);
    expect(text).toContain("MDX doesn't collect or send any data about you.");
    expect(text).toContain('Command palette that finds documents by name');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
