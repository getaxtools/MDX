import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { FIXTURE_HOST, fixtureRequests, GUIDE_ADDRESS, WebDocumentPage } from '../../pages/WebDocumentPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('opening a web document', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let webDocument: WebDocumentPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace });
    mainWindow = new MainWindowPage(app.browser);
    webDocument = new WebDocumentPage(app.browser, mainWindow);
    await mainWindow.emptyStateText();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('opens an address typed in the Open Web Address dialog as a marked, read-only tab', async () => {
    await webDocument.openWithDialog(GUIDE_ADDRESS);

    await mainWindow.waitForDocumentHeading('Guide');
    await webDocument.waitForWebTab('guide.md');
    await mainWindow.waitForStatusBarText(`From ${FIXTURE_HOST}`);
    const statusBar = await mainWindow.statusBarText();
    for (const part of ['Read-only', 'Fetched ', 'Refresh', 'Save a Copy', 'Copy Address']) {
      expect(statusBar).toContain(part);
    }
    expect(fixtureRequests(workspace.profileFolder).map((request) => request.url)).toEqual([GUIDE_ADDRESS]);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('opens an address typed in the command palette', async () => {
    await webDocument.openFromPalette(GUIDE_ADDRESS);

    await mainWindow.waitForDocumentHeading('Guide');
    await webDocument.waitForWebTab('guide.md');
    await mainWindow.waitForStatusBarText(`From ${FIXTURE_HOST}`);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });
});
