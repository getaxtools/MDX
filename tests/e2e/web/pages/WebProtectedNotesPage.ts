import { createTranslator, type MessageKey } from '@mdx/i18n';
import type { Locator } from 'playwright-core';
import { expect } from 'vitest';
import { WebControlWheelPage } from './WebControlWheelPage';
import type { WebMainWindowPage } from './WebMainWindowPage';

const translator = createTranslator();
const SECTION_SELECTOR = 'section[aria-labelledby="protected-notes-heading"]';
const DIALOG_SELECTOR = '[role="dialog"]';

function text(key: MessageKey): string {
  return translator.translate(key);
}

/** A Notes workspace with its protected section, driven as the user would. */
export class WebProtectedNotesPage {
  constructor(private readonly mainWindow: WebMainWindowPage) {}

  private get page() {
    return this.mainWindow.page;
  }

  async createNotesWorkspace(name: string): Promise<void> {
    await new WebControlWheelPage(this.mainWindow).turnOnNotes();
    await this.mainWindow.runCommandFromPalette('New Workspace…');
    const dialog = this.page.locator(DIALOG_SELECTOR);
    await dialog.locator('input#workspace-name').fill(name);
    await dialog.locator('select#workspace-kind').selectOption('notes');
    await this.mainWindow.waitForEmptyNotesFolder();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await this.section().waitFor();
  }

  section(): Locator {
    return this.page.locator(SECTION_SELECTOR);
  }

  /** The section's heading, such as "Protected notes Unlocked". */
  async headingName(): Promise<string> {
    const heading = this.section().locator('h2');
    await heading.waitFor();
    return (await heading.innerText()).replaceAll(/\s+/g, ' ').trim();
  }

  async waitForState(
    stateKey: 'protectedNotes.section.locked' | 'protectedNotes.section.unlocked',
  ): Promise<void> {
    const expected = `${text('protectedNotes.section.title')} ${text(stateKey)}`;
    await expect.poll(() => this.headingName()).toBe(expected);
  }

  async startSetUp(): Promise<Locator> {
    await this.section()
      .getByRole('button', { name: text('protectedNotes.section.protectNotes'), exact: true })
      .click();
    const dialog = this.page.locator(DIALOG_SELECTOR);
    await dialog.waitFor();
    return dialog;
  }

  async choosePassword(password: string): Promise<void> {
    const dialog = this.page.locator(DIALOG_SELECTOR);
    await dialog.getByRole('button', { name: text('protectedNotes.setUp.continue'), exact: true }).click();
    await dialog.locator('#protected-password').fill(password);
    await dialog.locator('#protected-password-again').fill(password);
    await dialog.getByRole('button', { name: text('protectedNotes.setUp.create'), exact: true }).click();
  }

  /** Waits for the recovery key that set-up shows once, and returns it. */
  async shownRecoveryKey(): Promise<string> {
    const key = this.page.locator(`${DIALOG_SELECTOR} .recovery-key code`);
    await key.waitFor();
    return key.innerText();
  }

  async confirmRecoveryKeyEnd(typedEnd: string): Promise<void> {
    const dialog = this.page.locator(DIALOG_SELECTOR);
    await dialog.locator('#protected-recovery-end').fill(typedEnd);
    await dialog.getByRole('button', { name: text('protectedNotes.setUp.finish'), exact: true }).click();
  }

  /** Sets up the section with a password, confirms the recovery key and returns it. */
  async setUp(password: string): Promise<string> {
    await this.startSetUp();
    await this.choosePassword(password);
    const recoveryKey = await this.shownRecoveryKey();
    await this.confirmRecoveryKeyEnd(recoveryKey.split('-').slice(-2).join('-'));
    await this.page.locator(DIALOG_SELECTOR).waitFor({ state: 'detached' });
    await this.waitForState('protectedNotes.section.unlocked');
    return recoveryKey;
  }

  /** Types the password into the unlock panel, ticking Remember on this PC when asked to. */
  async enterPassword(password: string, { shouldRemember = false } = {}): Promise<void> {
    const section = this.section();
    await section.locator('#protected-unlock-password').fill(password);
    if (shouldRemember) await section.getByLabel(text('protectedNotes.unlock.remember')).check();
    await section.getByRole('button', { name: text('protectedNotes.unlock.unlock'), exact: true }).click();
  }

  async unlock(password: string, options: { readonly shouldRemember?: boolean } = {}): Promise<void> {
    await this.enterPassword(password, options);
    await this.waitForState('protectedNotes.section.unlocked');
  }

  /** The problem the unlock panel reports, once it reports one. */
  async unlockProblem(): Promise<string> {
    const problem = this.section().locator('#protected-unlock-problem');
    await expect.poll(async () => (await problem.innerText()).trim()).not.toBe('');
    return (await problem.innerText()).trim();
  }

  async hasPasswordField(): Promise<boolean> {
    return this.section().locator('#protected-unlock-password').isVisible();
  }

  async createNote(title: string): Promise<void> {
    await this.section()
      .getByRole('button', { name: text('protectedNotes.section.newNote'), exact: true })
      .click();
    const field = this.section().getByLabel(text('protectedNotes.section.newNoteTitle'));
    await field.fill(title);
    await field.press('Enter');
    await this.mainWindow.waitForActiveTab(title);
    await expect.poll(async () => (await this.mainWindow.editorState()).hasFocus).toBe(true);
  }

  async noteTitles(): Promise<string[]> {
    return (await this.section().locator('ul button').allInnerTexts()).map((title) => title.trim());
  }

  async waitForNoteTitles(expectedTitles: readonly string[]): Promise<void> {
    await expect.poll(() => this.noteTitles()).toEqual(expectedTitles);
  }

  noteRow(title: string): Locator {
    return this.section().locator('ul').getByRole('button', { name: title, exact: true });
  }

  async openNote(title: string): Promise<void> {
    await this.noteRow(title).click();
    await this.mainWindow.waitForActiveTab(title);
  }

  /** The open note's row, which the sidebar marks as the current page. */
  openNoteRow(): Locator {
    return this.section().locator(
      'ul[aria-labelledby="protected-notes-heading"] button[aria-current="page"]',
    );
  }

  async lockFromHeader(): Promise<void> {
    await this.section()
      .getByRole('button', { name: text('protectedNotes.lock.command'), exact: true })
      .click();
    await this.waitForState('protectedNotes.section.locked');
  }

  async lockFromStatusBar(): Promise<void> {
    await this.mainWindow
      .statusBar()
      .getByRole('button', { name: text('protectedNotes.lock.command'), exact: true })
      .click();
  }

  /** Unlocks a section this PC remembers, with its one Unlock button. */
  async unlockOnThisPc(): Promise<void> {
    await this.section().getByText(text('protectedNotes.unlock.rememberedHere'), { exact: true }).waitFor();
    await this.section()
      .getByRole('button', { name: text('protectedNotes.unlock.unlock'), exact: true })
      .click();
  }

  async forgetThisPc(): Promise<void> {
    await this.section()
      .getByRole('button', { name: text('protectedNotes.unlock.forgetThisPc'), exact: true })
      .click();
  }
}
