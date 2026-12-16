import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp, type WorkspaceFileOption } from '../../support/WebApp';

const WORKSPACE_FILE: WorkspaceFileOption = {
  fileName: 'journal.mdxworkspace',
  contents: {
    format: 'mdx-workspace',
    formatVersion: 1,
    name: 'Journal',
    kind: 'notes',
    roots: ['notes-on-another-machine'],
  },
};

describe('opening a Notes workspace file', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('open a Notes workspace file, choose its folder, the tree shows', async () => {
    app = await WebApp.launch({ workspaceFile: WORKSPACE_FILE });
    const mainWindow = new WebMainWindowPage(app.page);
    const confirmation = mainWindow.workspaceFileConfirmation('Journal');
    await confirmation.waitFor();
    await confirmation.getByRole('button', { name: 'Turn On Notes and Open', exact: true }).click();

    const dialog = app.page.getByRole('dialog');
    await dialog.locator('[role="group"][aria-labelledby="notes-location-label"] code').waitFor();
    expect(await dialog.locator('input#workspace-name').inputValue()).toBe('Journal');
    expect(await dialog.locator('select#workspace-kind').count()).toBe(0);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.confirmNotesFolder({ holdsFiles: false });
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();

    await expect.poll(() => app.windowTitle()).toBe('Journal - MDX');
    await mainWindow.sidebarSection('notes.tree.title').first().waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
