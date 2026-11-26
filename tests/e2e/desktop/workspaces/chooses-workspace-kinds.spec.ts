import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { WorkspaceKindsPage } from '../../pages/WorkspaceKindsPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('choosing workspace kinds', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let kindsPage: WorkspaceKindsPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace, documentFileNames: ['release-notes.md'] });
    mainWindow = new MainWindowPage(app.browser);
    kindsPage = new WorkspaceKindsPage(app.browser, mainWindow);
    await mainWindow.waitForTabs(['release-notes.md']);
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('turn on Spec viewer and choose it from the kinds page', async () => {
    await kindsPage.openFromCommandPalette();
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);

    await kindsPage.turnOnKind('Spec viewer');
    await kindsPage.waitForAnnouncement('workspaceKinds.page.turnedOn', { kind: 'Spec viewer' });
    await kindsPage.chooseKind('Spec viewer');

    await kindsPage.waitForAnnouncement('workspaceKinds.notice.shown', { kind: 'Spec viewer' });
    expect(await kindsPage.isKindActive('Spec viewer')).toBe(true);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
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
