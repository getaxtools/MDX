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

  async createNote(name: string): Promise<void> {
    await this.startNewNote(name);
    await this.mainWindow.waitForActiveTab(`${name}.md`);
  }

  /** Types a name into New Note and presses Enter, whether or not a note is made. */
  async startNewNote(name: string): Promise<void> {
    await this.page.locator('button[aria-label="New Note"]').click();
    const input = this.page.locator('input[aria-label="Name of the new note"]');
    await input.fill(name);
    await input.press('Enter');
  }

  async renameNote(name: string, newName: string): Promise<void> {
    await this.noteRow(name).press('F2');
    const input = this.page.locator(`input[aria-label="New name for ${name}"]`);
    await input.fill(newName);
    await input.press('Enter');
  }

  /**
   * Renames a note that other notes link to. The key is sent as a keydown alone: with a full Enter press
   * the dialog that offers the link updates opens between the keydown and its keypress, which then
   * lands on the dialog's focused button.
   */
  async renameNoteLinkedFromOthers(name: string, newName: string): Promise<void> {
    await this.noteRow(name).press('F2');
    const input = this.page.locator(`input[aria-label="New name for ${name}"]`);
    await input.fill(newName);
    await input.dispatchEvent('keydown', { key: 'Enter' });
  }

  /** Cuts a note and pastes it under another one, as that note's child. */
  async moveNoteUnder(name: string, parentName: string): Promise<void> {
    await this.mainWindow.openContextMenuOn(this.noteRow(name));
    await this.mainWindow.chooseMenuItem('notes.tree.cut');
    await this.mainWindow.openContextMenuOn(this.noteRow(parentName));
    await this.mainWindow.chooseMenuItem('notes.tree.pasteAsChild');
  }

  /** Presses Delete on a note and agrees to move it to the trash. */
  async moveNoteToTrash(name: string): Promise<void> {
    await this.noteRow(name).press('Delete');
    await this.page.getByRole('alertdialog').getByRole('button', { name: 'Move to Trash' }).click();
  }

  /** The notes and headings the editor offers while a wiki-link is typed. */
  async suggestionLabels(): Promise<string[]> {
    return this.page.locator('.cm-tooltip-autocomplete [role="option"] .cm-completionLabel').allInnerTexts();
  }

  /** Opens Change Location in Settings and waits for the question about moving the notes to a folder. */
  async startMovingNotes(newFolder: string): Promise<void> {
    await this.mainWindow.pressShortcut('Ctrl+,');
    const section = this.page.locator('section[aria-labelledby="settings-section-notes"]');
    await section.getByRole('button', { name: 'Change Location…' }).click();
    await this.page.getByRole('alertdialog').getByText(`Move your notes to ${newFolder}?`).waitFor();
  }

  async confirmMovingNotes(): Promise<void> {
    await this.page.getByRole('alertdialog').getByRole('button', { name: 'Move Notes' }).click();
  }

  /** What the app offers once the notes are in their new folder. */
  removalOffer(newFolder: string): Locator {
    return this.page.getByRole('alertdialog').filter({ hasText: `Your notes are now in ${newFolder}` });
  }

  async openTrash(): Promise<Locator> {
    await this.page.locator('button[aria-label="Show Trash"]').click();
    const trash = this.dialog();
    await trash.waitFor();
    return trash;
  }
}
