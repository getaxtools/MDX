import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebWorkspaceKindsPage } from '../../pages/WebWorkspaceKindsPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('choosing workspace kinds', () => {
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

  it('turn on Spec viewer and choose it from the kinds page', async () => {
    await kindsPage.openFromCommandPalette();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await kindsPage.turnOnKind('Spec viewer');
    await kindsPage.waitForAnnouncement('workspaceKinds.page.turnedOn', { kind: 'Spec viewer' });
    await kindsPage.chooseKind('Spec viewer');

    await kindsPage.waitForAnnouncement('workspaceKinds.notice.shown', { kind: 'Spec viewer' });
    expect(await kindsPage.isKindActive('Spec viewer')).toBe(true);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('esc on the kinds page goes back to the document', async () => {
    await kindsPage.openFromCommandPalette();

    await mainWindow.pressShortcut('Escape');

    await kindsPage.waitUntilClosed();
    await mainWindow.waitForTabs(['release-notes.md']);
    await kindsPage.openFromCommandPalette();
    expect(await kindsPage.isKindActive('Markdown viewer')).toBe(true);
  });
});
