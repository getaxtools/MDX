import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { savedLocationOf, WebApp } from '../../support/WebApp';

describe('restarting the browser harness', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('reopens the tabs and the active tab the app had', async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md', 'release-notes.md'] });
    let mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);
    await mainWindow.activateTab('getting-started.md');
    await mainWindow.waitForActiveTab('getting-started.md');

    app = await app.restart();
    mainWindow = new WebMainWindowPage(app.page);

    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);
    expect(await mainWindow.activeTabName()).toBe('getting-started.md');
  });

  it('keeps the text of the documents, including what another program wrote', async () => {
    app = await WebApp.launch({ writtenDocuments: { 'probe.md': '# Probe\n' } });
    await new WebMainWindowPage(app.page).waitForDocumentHeading('Probe');
    await app.writeDocument('probe.md', '# Rewritten\n');
    await app.writeDocument('other.md', '# Other\n');

    app = await app.restart();

    await new WebMainWindowPage(app.page).waitForDocumentHeading('Rewritten');
    expect(await app.documentText('other.md')).toBe('# Other\n');
  });

  it('keeps the workspaces and starts in the one shown last', async () => {
    app = await WebApp.launch({ documentFileNames: ['release-notes.md'] });
    let mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(['release-notes.md']);
    await mainWindow.runCommandFromPalette('New Workspace…');
    const dialog = app.page.getByRole('dialog');
    await dialog.locator('input#workspace-name').fill('Handbook');
    await dialog.locator('label', { hasText: 'Choose a folder' }).click();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await mainWindow.waitForTabs([]);

    app = await app.restart({ documentFileNames: ['getting-started.md'] });
    mainWindow = new WebMainWindowPage(app.page);

    await mainWindow.waitForTabs(['getting-started.md']);
    await expect.poll(() => app.windowTitle()).toBe('getting-started.md - Handbook - MDX');
    await mainWindow.runCommandFromPalette('Workspace: Default');
    await mainWindow.waitForTabs(['release-notes.md']);
  });

  it('opens only the documents named at the restart', async () => {
    app = await WebApp.launch({ documentFileNames: ['release-notes.md'] });
    await new WebMainWindowPage(app.page).waitForTabs(['release-notes.md']);

    app = await app.restart({ documentFileNames: ['math.md'] });

    await new WebMainWindowPage(app.page).waitForTabs(['release-notes.md', 'math.md']);
  });
});

describe('launching the browser harness on a saved state', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('starts with the tabs and favourites the state holds', async () => {
    const location = savedLocationOf('getting-started.md');
    app = await WebApp.launch({
      storedDocumentFileNames: ['getting-started.md'],
      savedState: {
        schemaVersion: 1,
        tabs: { tabs: [{ location, isPinned: false, scrollRatio: 0 }], activeKey: location.canonicalKey },
        recentFiles: [],
        favourites: [{ location, kind: 'file' }],
        favouriteGroups: [],
        explorerFolders: [],
      },
    });
    const mainWindow = new WebMainWindowPage(app.page);

    await mainWindow.waitForTabs(['getting-started.md']);
    await mainWindow.waitForDocumentHeading('Getting started');
    expect(await app.page.getByRole('navigation').getByRole('treeitem').allInnerTexts()).toContain(
      'getting-started.md',
    );
  });
});
