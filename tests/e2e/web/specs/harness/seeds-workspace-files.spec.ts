import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp, type WorkspaceFileOption } from '../../support/WebApp';

const HANDBOOK_FILE: WorkspaceFileOption = {
  fileName: 'handbook.mdxworkspace',
  contents: {
    format: 'mdx-workspace',
    formatVersion: 1,
    name: 'Handbook',
    kind: 'markdownViewer',
    roots: ['.'],
    favourites: [{ path: 'release-notes.md', kind: 'file' }],
  },
};

describe('the workspace file seed of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launch(workspaceFile?: WorkspaceFileOption): Promise<void> {
    app = await WebApp.launch({
      storedDocumentFileNames: ['release-notes.md'],
      ...(workspaceFile && { workspaceFile }),
    });
    mainWindow = new WebMainWindowPage(app.page);
  }

  it('offers no workspace when no workspace file is given', async () => {
    await launch();

    await mainWindow.waitForEmptyState();
    expect(await mainWindow.workspaceFileConfirmation('Handbook').isVisible()).toBe(false);
  });

  it('starts the app with a workspace file to confirm, which opens its workspace', async () => {
    await launch(HANDBOOK_FILE);
    const confirmation = mainWindow.workspaceFileConfirmation('Handbook');
    await confirmation.waitFor();

    await confirmation.getByRole('button', { name: 'Open', exact: true }).click();

    await mainWindow.waitForFavourites(['release-notes.md']);
    await expect.poll(() => app.windowTitle()).toBe('Handbook - MDX');
  });

  it('offers a workspace file the app is handed while it runs', async () => {
    await launch();
    await mainWindow.waitForEmptyState();

    await app.openWorkspaceFileWhileRunning(HANDBOOK_FILE);

    await mainWindow.workspaceFileConfirmation('Handbook').waitFor();
  });

  it('refuses a workspace file that is not one', async () => {
    await launch({ fileName: 'broken.mdxworkspace', contents: { format: 'something-else' } });

    await app.page.getByText('This is not an MDX workspace file.').waitFor();
    expect(await mainWindow.workspaceFileConfirmation('Handbook').isVisible()).toBe(false);
  });

  it('starts again on a workspace file the app already holds without asking', async () => {
    await launch(HANDBOOK_FILE);
    const confirmation = mainWindow.workspaceFileConfirmation('Handbook');
    await confirmation.getByRole('button', { name: 'Open', exact: true }).click();
    await expect.poll(() => app.windowTitle()).toBe('Handbook - MDX');
    await mainWindow.runCommandFromPalette('Workspace: Default');
    await expect.poll(() => app.windowTitle()).toBe('Default - MDX');

    app = await app.restart({ workspaceFile: HANDBOOK_FILE });
    mainWindow = new WebMainWindowPage(app.page);

    await expect.poll(() => app.windowTitle()).toBe('Handbook - MDX');
    expect(await app.page.getByRole('dialog').count()).toBe(0);
  });
});
