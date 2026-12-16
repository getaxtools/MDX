import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const DOCUMENTS = ['getting-started.md', 'release-notes.md', 'math.md'];

describe('managing tabs', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  async function openDocuments() {
    app = await WebApp.launch({ documentFileNames: DOCUMENTS });
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(DOCUMENTS);
    return mainWindow;
  }

  it('closes the other tabs from a tab’s context menu', async () => {
    const mainWindow = await openDocuments();

    await mainWindow.openContextMenuOn(mainWindow.tab('release-notes.md'));
    await mainWindow.chooseMenuItem('tabs.closeOthers');

    await mainWindow.waitForTabs(['release-notes.md']);
  });

  it('closes the tabs to the right from a tab’s context menu', async () => {
    const mainWindow = await openDocuments();

    await mainWindow.openContextMenuOn(mainWindow.tab('getting-started.md'));
    await mainWindow.chooseMenuItem('tabs.closeToTheRight');

    await mainWindow.waitForTabs(['getting-started.md']);
  });

  it('moves the active tab with Ctrl+Shift+PageUp', async () => {
    const mainWindow = await openDocuments();
    await mainWindow.waitForActiveTab('math.md');

    await mainWindow.pressShortcut('Ctrl+Shift+PageUp');

    await mainWindow.waitForTabs(['getting-started.md', 'math.md', 'release-notes.md']);
  });

  it('pins a tab, which moves it to the front', async () => {
    const mainWindow = await openDocuments();

    await mainWindow.openContextMenuOn(mainWindow.tab('math.md'));
    await mainWindow.chooseMenuItem('tabs.pin');

    await mainWindow.waitForTabs(['📌 math.md', 'getting-started.md', 'release-notes.md']);
  });

  it('marks a tab whose file was deleted by another program', async () => {
    const mainWindow = await openDocuments();

    await app.deleteDocument('release-notes.md');
    await app.reportChange('release-notes.md');

    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md (file not found)', 'math.md']);
  });

  it('reopens a document at the place it was scrolled to before a restart', async () => {
    const lines = Array.from(
      { length: 200 },
      (_, index) => `Paragraph ${String(index + 1)} of a long document.\n`,
    );
    app = await WebApp.launch({ writtenDocuments: { 'long.md': `# Long\n\n${lines.join('\n')}` } });
    const firstRun = new WebMainWindowPage(app.page);
    await firstRun.waitForDocumentHeading('Long');
    await firstRun.scrollDocumentTo(0.5);
    await expect
      .poll(
        async () =>
          (await app.savedState())?.tabs.tabs.find((tab) => tab.location.fileName === 'long.md')
            ?.scrollRatio ?? 0,
      )
      .toBeGreaterThan(0.4);

    app = await app.restart();
    const secondRun = new WebMainWindowPage(app.page);
    await secondRun.waitForDocumentHeading('Long');

    await expect.poll(() => secondRun.documentScrollTop()).toBeGreaterThan(0);
  });
});
