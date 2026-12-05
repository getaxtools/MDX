import type { MessageKey } from '@mdx/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebControlWheelPage } from '../../pages/WebControlWheelPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const FOLDERS_TITLE = 'explorer.folders.title';
const NOTES_TITLE = 'notes.tree.title';

describe('the Notes tree in place of Folders', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ showsDocumentsFolder: true });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.treeItem(FOLDERS_TITLE, 'documents').waitFor();
  });

  afterEach(async () => {
    await app.quit();
  });

  async function createNotesWorkspace(name: string): Promise<void> {
    await mainWindow.runCommandFromPalette('New Workspace…');
    const dialog = app.page.getByRole('dialog');
    await dialog.locator('input#workspace-name').fill(name);
    await dialog.locator('select#workspace-kind').selectOption('notes');
    await mainWindow.waitForEmptyNotesFolder();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect.poll(() => app.windowTitle()).toBe(`${name} - MDX`);
  }

  async function createNote(name: string): Promise<void> {
    await app.page.locator('button[aria-label="New Note"]').click();
    const input = app.page.locator('input[aria-label="Name of the new note"]');
    await input.fill(name);
    await input.press('Enter');
    await mainWindow.waitForActiveTab(`${name}.md`);
  }

  async function waitForSectionTitles(expected: { shown: MessageKey; hidden: MessageKey }): Promise<void> {
    await mainWindow.sidebarSection(expected.shown).first().waitFor();
    await expect.poll(() => mainWindow.sidebarSection(expected.hidden).count()).toBe(0);
  }

  it('switching to a Notes workspace shows its tree', async () => {
    await new WebControlWheelPage(mainWindow).turnOnNotes();
    await createNotesWorkspace('Journal');
    await createNote('Plan');

    await waitForSectionTitles({ shown: NOTES_TITLE, hidden: FOLDERS_TITLE });
    await mainWindow.treeItem(NOTES_TITLE, 'Plan').waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.runCommandFromPalette('Workspace: Default');
    await waitForSectionTitles({ shown: FOLDERS_TITLE, hidden: NOTES_TITLE });
    await mainWindow.treeItem(FOLDERS_TITLE, 'documents').waitFor();

    await mainWindow.runCommandFromPalette('Workspace: Journal');
    await waitForSectionTitles({ shown: NOTES_TITLE, hidden: FOLDERS_TITLE });
    await mainWindow.treeItem(NOTES_TITLE, 'Plan').waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
