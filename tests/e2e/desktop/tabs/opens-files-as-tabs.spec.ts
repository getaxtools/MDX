import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('opening files as tabs', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp | undefined;

  beforeEach(() => {
    workspace = TestWorkspace.create();
  });

  afterEach(async () => {
    await app?.quit();
    workspace.remove();
  });

  it('opens a file passed to a second launch in the running window', async () => {
    app = await DesktopApp.launch({ workspace, documentFileNames: ['getting-started.md'] });
    const mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForTabs(['getting-started.md']);

    await DesktopApp.launchSecondInstance({ workspace, documentFileNames: ['release-notes.md'] });

    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);
    expect(await mainWindow.activeTabName()).toBe('release-notes.md');
  });
});
