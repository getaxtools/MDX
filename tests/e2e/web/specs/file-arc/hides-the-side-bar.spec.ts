import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const HIDE_BUTTON = 'button[aria-label="Hide side bar"]';
const SHOW_BUTTON = 'button[aria-label="Show side bar"]';
const EXPLORER_BUTTON = 'nav[aria-label="Panels"] button[aria-label="Explorer"]';

describe('hiding and showing the side bar', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ showsDocumentsFolder: true, documentFileNames: ['getting-started.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForActiveTab('getting-started.md');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('the header button hides the side bar', async () => {
    await app.page.locator(HIDE_BUTTON).click();

    await app.page.locator(SHOW_BUTTON).waitFor();
    expect(await app.page.locator(HIDE_BUTTON).count()).toBe(0);
    expect(await app.page.locator(EXPLORER_BUTTON).getAttribute('aria-pressed')).toBe('false');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await app.page.locator(SHOW_BUTTON).click();

    await app.page.locator(HIDE_BUTTON).waitFor();
    expect(await app.page.locator(SHOW_BUTTON).count()).toBe(0);
    expect(await app.page.locator(EXPLORER_BUTTON).getAttribute('aria-pressed')).toBe('true');
  });

  it('a hidden side bar stays hidden after a restart', async () => {
    await app.page.locator(HIDE_BUTTON).click();
    await app.page.locator(SHOW_BUTTON).waitFor();

    app = await app.restart();
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForActiveTab('getting-started.md');

    expect(await app.page.locator(SHOW_BUTTON).isVisible()).toBe(true);
    expect(await app.page.locator(HIDE_BUTTON).count()).toBe(0);
  });
});
