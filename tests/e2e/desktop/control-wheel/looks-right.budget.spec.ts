import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ControlWheelPage } from '../../pages/ControlWheelPage';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

const OPEN_MOTION_BUDGET_MS = 200;

// The UI test build lets planned kinds be chosen, so the wheel shows Markdown viewer and Notes.
describe('Control wheel look and motion', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let controlWheel: ControlWheelPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace });
    const mainWindow = new MainWindowPage(app.browser);
    controlWheel = new ControlWheelPage(app.browser, mainWindow);
    await mainWindow.emptyStateText();
    await controlWheel.openControlWheel();
    await controlWheel.openKindSettings();
    await controlWheel.setKindEnabled('Notes', true);
    await controlWheel.pressInWheel('Escape');
    await controlWheel.pressInWheel('Escape');
    await app.browser.waitUntil(async () => !(await controlWheel.isOpen()));
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('the open motion finishes within 200 milliseconds', async (context) => {
    if (await controlWheel.isMotionReduced()) context.skip('The system asks for reduced motion');

    const openingMs = await controlWheel.openMotionMs();

    expect(openingMs).toBeLessThanOrEqual(OPEN_MOTION_BUDGET_MS);
  });
});
