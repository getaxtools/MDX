import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp, type WorkspaceFileOption } from '../../support/WebApp';

const WORKSPACE_FILE: WorkspaceFileOption = {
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

describe('opening a workspace file', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launch(): Promise<void> {
    app = await WebApp.launch({
      storedDocumentFileNames: ['release-notes.md'],
      workspaceFile: WORKSPACE_FILE,
    });
    mainWindow = new WebMainWindowPage(app.page);
  }

  it('open a workspace file shows the confirmation, and Open shows the workspace', async () => {
    await launch();
    const confirmation = mainWindow.workspaceFileConfirmation('Handbook');
    await confirmation.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await confirmation.getByRole('button', { name: 'Open', exact: true }).click();

    await mainWindow.waitForFavourites(['release-notes.md']);
    await expect.poll(() => app.windowTitle()).toBe('Handbook - MDX');
  });

  it('opening the same file again switches to its workspace without asking', async () => {
    await launch();
    await mainWindow
      .workspaceFileConfirmation('Handbook')
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await expect.poll(() => app.windowTitle()).toBe('Handbook - MDX');
    await mainWindow.pressShortcut('Ctrl+Alt+W');
    await app.page.getByRole('dialog').getByRole('combobox').fill('Default');
    await mainWindow.pressShortcut('Enter');
    await expect.poll(() => app.windowTitle()).toBe('Default - MDX');

    app = await app.restart({ workspaceFile: WORKSPACE_FILE });
    mainWindow = new WebMainWindowPage(app.page);

    await expect.poll(() => app.windowTitle()).toBe('Handbook - MDX');
    expect(await app.page.getByRole('dialog').count()).toBe(0);
  });
});
