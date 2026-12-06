import type { Locator } from 'playwright-core';
import { WebControlWheelPage } from './WebControlWheelPage';
import type { WebMainWindowPage } from './WebMainWindowPage';

const NOTES_TREE_TITLE = 'notes.tree.title';

/** A Notes workspace driven as the user would: turned on, created, and its tree. */
export class WebNotesPage {
  private isNotesOn = false;

  constructor(private readonly mainWindow: WebMainWindowPage) {}

  private get page() {
    return this.mainWindow.page;
  }

  /** Turns Notes on and creates a Notes workspace in the folder New Workspace suggests. */
  async createNotesWorkspace(
    name: string,
    { holdsFiles = false }: { readonly holdsFiles?: boolean } = {},
  ): Promise<void> {
    await this.startNewNotesWorkspace(name);
    await this.mainWindow.confirmNotesFolder({ holdsFiles });
    await this.dialog().getByRole('button', { name: 'Create', exact: true }).click();
    await this.mainWindow.sidebarSection(NOTES_TREE_TITLE).first().waitFor();
  }

  /** Fills New Workspace as far as the Notes folder step, which stays open. */
  async startNewNotesWorkspace(name: string): Promise<void> {
    if (!this.isNotesOn) await new WebControlWheelPage(this.mainWindow).turnOnNotes();
    this.isNotesOn = true;
    await this.mainWindow.runCommandFromPalette('New Workspace…');
    const dialog = this.dialog();
    await dialog.locator('input#workspace-name').fill(name);
    await dialog.locator('select#workspace-kind').selectOption('notes');
    await dialog.locator('[role="group"][aria-labelledby="notes-location-label"] code').waitFor();
  }

  /** The folder New Workspace offers for the notes. */
  async suggestedFolder(): Promise<string> {
    return this.dialog().locator('[role="group"][aria-labelledby="notes-location-label"] code').innerText();
  }

  dialog(): Locator {
    return this.page.locator('[role="dialog"]');
  }

  noteRow(name: string): Locator {
    return this.mainWindow.treeItem(NOTES_TREE_TITLE, name);
  }

  async openNote(name: string): Promise<void> {
    await this.noteRow(name).click();
    await this.mainWindow.waitForDocumentHeading(name);
  }
}
