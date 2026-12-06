import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

describe('the open request probe of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launch(documentFileNames: readonly string[]): Promise<void> {
    app = await WebApp.launch({ documentFileNames, storedDocumentFileNames: ['release-notes.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs([...documentFileNames]);
  }

  it('opens a document another launch asked the running app for', async () => {
    await launch(['getting-started.md']);

    await app.requestDocuments(['release-notes.md']);

    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);
    expect(await mainWindow.activeTabName()).toBe('release-notes.md');
  });

  it('asks the app to show a workspace with a document in it', async () => {
    await launch([]);
    await mainWindow.runCommandFromPalette('New Workspace…');
    const dialog = app.page.getByRole('dialog');
    await dialog.locator('input#workspace-name').fill('Handbook');
    await dialog.locator('label', { hasText: 'Choose a folder' }).click();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect.poll(() => app.windowTitle()).toBe('Handbook - MDX');
    await mainWindow.runCommandFromPalette('Workspace: Default');
    await expect.poll(() => app.windowTitle()).toBe('Default - MDX');

    await app.askToShowWorkspace('Handbook', ['release-notes.md']);

    await expect.poll(() => app.windowTitle()).toBe('release-notes.md - Handbook - MDX');
    await mainWindow.waitForTabs(['release-notes.md']);
  });

  it('fails when the workspace is not one the app holds', async () => {
    await launch([]);

    await expect(app.askToShowWorkspace('Missing')).rejects.toThrow(
      'The app holds no workspace named Missing',
    );
  });
});
