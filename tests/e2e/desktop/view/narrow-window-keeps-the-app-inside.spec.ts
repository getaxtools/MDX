import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

const NARROW_WINDOW_WIDTH_PX = 760;
const WINDOW_HEIGHT_PX = 800;
const WINDOW_SIZE_TOLERANCE_PX = 2;

function widthBeyondTheWindowPx(): number {
  const root = document.documentElement;
  return root.scrollWidth - root.clientWidth;
}

describe('a narrow window', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace, documentFileNames: ['release-notes.md'] });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.documentHeading();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('with the explorer shown does not scroll sideways', async () => {
    await app.browser.setWindowSize(NARROW_WINDOW_WIDTH_PX, WINDOW_HEIGHT_PX);
    await app.browser.waitUntil(
      async () =>
        Math.abs((await app.browser.getWindowSize()).width - NARROW_WINDOW_WIDTH_PX) <=
        WINDOW_SIZE_TOLERANCE_PX,
    );

    expect(await mainWindow.isExplorerVisible()).toBe(true);
    expect(await app.browser.execute(widthBeyondTheWindowPx)).toBe(0);
  });
});
