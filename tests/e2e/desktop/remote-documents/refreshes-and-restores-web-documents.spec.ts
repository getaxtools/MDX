import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { fixtureRequests, GUIDE_ADDRESS, WebDocumentPage } from '../../pages/WebDocumentPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const GUIDE_ETAG = '"guide-v1"';

describe('a web tab after it was fetched', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let webDocument: WebDocumentPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    await launch();
    await mainWindow.emptyStateText();
    await webDocument.openFromPalette(GUIDE_ADDRESS);
    await mainWindow.waitForDocumentHeading('Guide');
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  async function launch(): Promise<void> {
    app = await DesktopApp.launch({ workspace });
    mainWindow = new MainWindowPage(app.browser);
    webDocument = new WebDocumentPage(app.browser, mainWindow);
  }

  it('Refresh asks only whether it changed and says when it has not', async () => {
    await webDocument.clickStatusBarButton('webDocument.refresh');

    await webDocument.waitForNoticeStartingWith('No changes since ');
    const [first, refresh, ...later] = fixtureRequests(workspace.profileFolder);
    expect(first?.etag).toBeNull();
    expect(refresh).toMatchObject({ url: GUIDE_ADDRESS, etag: GUIDE_ETAG });
    expect(later).toEqual([]);
    await mainWindow.waitForDocumentHeading('Guide');
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('comes back after a restart from the copy on this PC, without a request', async () => {
    const requestsBefore = fixtureRequests(workspace.profileFolder);
    await app.quit();

    await launch();

    await mainWindow.waitForDocumentHeading('Guide');
    await webDocument.waitForWebTab('guide.md');
    expect(fixtureRequests(workspace.profileFolder)).toEqual(requestsBefore);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('offers Fetch Again when the copy on this PC was cleared, and asks the site only then', async () => {
    await app.quit();
    rmSync(join(workspace.profileFolder, 'Cache', 'remote'), { recursive: true, force: true });
    const requestsBefore = fixtureRequests(workspace.profileFolder);

    await launch();

    await mainWindow.waitForNotice('errors.remoteCache.notStored', {});
    expect(fixtureRequests(workspace.profileFolder)).toEqual(requestsBefore);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);

    await mainWindow.clickNoticeAction('webDocument.fetchAgain');

    await mainWindow.waitForDocumentHeading('Guide');
    const requestsAfter = fixtureRequests(workspace.profileFolder);
    expect(requestsAfter.slice(0, requestsBefore.length)).toEqual(requestsBefore);
    expect(requestsAfter.slice(requestsBefore.length).map((request) => request.url)).toEqual([GUIDE_ADDRESS]);
  });
});
