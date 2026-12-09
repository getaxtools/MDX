import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebWorkspaceKindsPage } from '../../pages/WebWorkspaceKindsPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('going home to the workspace kinds page', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let kindsPage: WebWorkspaceKindsPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['release-notes.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    kindsPage = new WebWorkspaceKindsPage(mainWindow);
    await mainWindow.waitForTabs(['release-notes.md']);
  });

  afterEach(async () => {
    await app.quit();
  });

  it('the home button opens the kinds page and the back button returns to the document', async () => {
    await kindsPage.openFromHomeButton();

    expect(await kindsPage.isHomeButtonPressed()).toBe(true);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await kindsPage.goBack('workspaceKinds.page.backToDocument');

    await kindsPage.waitUntilClosed();
    await mainWindow.waitForTabs(['release-notes.md']);
    expect(await kindsPage.isHomeButtonPressed()).toBe(false);
  });

  it('the home button closes the kinds page when pressed again', async () => {
    await kindsPage.openFromHomeButton();

    await kindsPage.pressHomeButton();

    await kindsPage.waitUntilClosed();
    await mainWindow.waitForTabs(['release-notes.md']);
  });
});
