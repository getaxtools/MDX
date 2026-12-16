import { afterEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { fixtureRequests, GUIDE_ADDRESS, WebDocumentPage } from '../../pages/WebDocumentPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('web addresses from outside the window', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let webDocument: WebDocumentPage;

  async function launchWith(address: string): Promise<void> {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace, extraArguments: [address] });
    mainWindow = new MainWindowPage(app.browser);
    webDocument = new WebDocumentPage(app.browser, mainWindow);
  }

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('command-line address: shows the address with Open and Cancel, and makes no request until Open', async () => {
    await launchWith(GUIDE_ADDRESS);

    expect(await webDocument.addressToConfirm()).toBe(GUIDE_ADDRESS);
    expect(fixtureRequests(workspace.profileFolder)).toEqual([]);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);

    await webDocument.answerAddressConfirmation('webAddressConfirmation.open');

    await mainWindow.waitForDocumentHeading('Guide');
    await webDocument.waitForWebTab('guide.md');
    await webDocument.waitForNoAddressToConfirm();
    expect(fixtureRequests(workspace.profileFolder).map((request) => request.url)).toEqual([GUIDE_ADDRESS]);
  });

  it('command-line address: Cancel closes the bar without a request', async () => {
    await launchWith(GUIDE_ADDRESS);
    await webDocument.addressToConfirm();

    await webDocument.answerAddressConfirmation('webAddressConfirmation.cancel');

    await webDocument.waitForNoAddressToConfirm();
    expect(fixtureRequests(workspace.profileFolder)).toEqual([]);
  });
});
