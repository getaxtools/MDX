import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { WebApp, type WebLaunchOptions } from '../../support/WebApp';

const SEARCH_BOX = 'input[type="search"][aria-label="Search in folders"]';

describe('Find in Folders', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  async function launch(options: WebLaunchOptions = {}): Promise<void> {
    app = await WebApp.launch({ showsDocumentsFolder: true, ...options });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.emptyStateText();
  }

  afterEach(async () => {
    await app.quit();
  });

  it('finds text in the opened folder and opens the document at the match', async () => {
    await launch();
    await mainWindow.pressShortcut('Ctrl+Shift+F');
    const searchBox = app.page.locator(SEARCH_BOX);
    await searchBox.fill('Release notes');
    await mainWindow.pressShortcut('Enter');

    const match = app.page.locator('button.match', { hasText: 'Release notes' }).first();
    await match.click();

    await mainWindow.waitForActiveTab('release-notes.md');
    await expect
      .poll(() => app.page.locator('[role="search"] [role="status"]').innerText())
      .toMatch(/^1 of \d+$/);
    expect(await app.page.locator('[role="search"] input').inputValue()).toBe('Release notes');
  });

  it('meets WCAG 2.2 AA with results shown', async () => {
    await launch();
    await mainWindow.pressShortcut('Ctrl+Shift+F');
    await app.page.locator(SEARCH_BOX).fill('the');
    await mainWindow.pressShortcut('Enter');
    await app.page.locator('button.match').first().waitFor();

    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('fills a pressed search option with the system highlight in a contrast theme', async () => {
    await launch({ forcedColors: 'active' });

    await mainWindow.pressShortcut('Ctrl+Shift+F');
    const panel = app.page.locator('section[aria-labelledby="folder-search-heading"]');
    await panel.locator(SEARCH_BOX).waitFor();
    await panel.locator('button[aria-label="Match Case"]').click();
    const pressedOption = panel.locator('button[aria-pressed="true"]');
    await pressedOption.waitFor();

    await waitForSystemHighlightFill(pressedOption);
  });
});
