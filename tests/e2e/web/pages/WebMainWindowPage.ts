import { createTranslator, type MessageKey } from '@mdx/i18n';
import type { Locator, Page } from 'playwright-core';
import { expect } from 'vitest';

const translator = createTranslator();

export class WebMainWindowPage {
  constructor(readonly page: Page) {}

  async tabNames(): Promise<string[]> {
    return trimmed(await this.page.getByRole('tab').allInnerTexts());
  }

  async activeTabName(): Promise<string> {
    return (await this.page.getByRole('tab', { selected: true }).innerText()).trim();
  }

  async waitForTabs(expectedNames: readonly string[]): Promise<void> {
    await expect.poll(() => this.tabNames()).toEqual(expectedNames);
  }

  async waitForActiveTab(expectedName: string): Promise<void> {
    await expect.poll(() => this.activeTabName()).toBe(expectedName);
  }

  async activateTab(fileName: string): Promise<void> {
    await this.page.getByRole('tab', { name: fileName }).click();
  }

  async closeTab(fileName: string): Promise<void> {
    await this.page
      .getByRole('tablist')
      .getByTitle(translator.translate('tabs.closeTab', { fileName }), { exact: true })
      .click();
  }

  /** Presses a shortcut such as `Ctrl+Shift+Tab` as the keyboard would. */
  async pressShortcut(shortcut: string): Promise<void> {
    await this.page.keyboard.press(keysFor(shortcut));
  }

  async documentHeading(): Promise<string> {
    return this.article().locator('h1').first().innerText();
  }

  async waitForDocumentHeading(expectedHeading: string): Promise<void> {
    await this.article().locator('h1', { hasText: expectedHeading }).waitFor();
  }

  renderedElements(elementSelector: string): Locator {
    return this.article().locator(elementSelector);
  }

  async renderedTexts(elementSelector: string): Promise<string[]> {
    const elements = await this.renderedElements(elementSelector).all();
    // Hidden content reads as empty, so a rule that hides it fails the test.
    return trimmed(
      await Promise.all(
        elements.map(async (element) => ((await element.isVisible()) ? element.innerText() : '')),
      ),
    );
  }

  async documentText(): Promise<string> {
    return this.article().innerText();
  }

  async waitForRenderedElement(elementSelector: string): Promise<void> {
    await this.renderedElements(elementSelector).first().waitFor({ state: 'attached' });
  }

  async waitForEmptyState(): Promise<void> {
    await this.page.locator('main p').first().waitFor();
  }

  async isExplorerVisible(): Promise<boolean> {
    return this.page.getByRole('navigation', { name: translator.translate('sidebar.label') }).isVisible();
  }

  async openEditor(): Promise<void> {
    await this.pressShortcut('Ctrl+E');
    await this.page.locator('[role="textbox"][aria-label^="Source of"]').waitFor();
  }

  /** Opens the command palette, finds a command by its name and runs it. */
  async runCommandFromPalette(commandName: string, search = commandName): Promise<void> {
    await this.pressShortcut('Ctrl+Shift+P');
    const palette = this.page.getByRole('dialog');
    await palette.getByRole('combobox').fill(`>${search}`);
    await palette.getByRole('option', { name: commandName }).first().waitFor();
    await this.pressShortcut('Enter');
  }

  sidebarSection(titleKey: MessageKey): Locator {
    const title = translator.translate(titleKey);
    return this.page
      .getByRole('navigation', { name: translator.translate('sidebar.label') })
      .locator(`xpath=.//h2[normalize-space(.)="${title}"]/ancestor::section[1]`);
  }

  treeItem(sectionTitleKey: MessageKey, name: string): Locator {
    return this.sidebarSection(sectionTitleKey).locator('div[role="treeitem"]', { hasText: name });
  }

  /**
   * Waits until New Workspace has looked into the Notes folder, and checks that it asks nothing about
   * files in a folder without any.
   */
  async waitForEmptyNotesFolder(): Promise<void> {
    const step = this.page.locator('[role="dialog"] [role="group"][aria-labelledby="notes-location-label"]');
    await step.locator('code').waitFor();
    await expect.poll(() => step.getAttribute('aria-busy')).not.toBe('true');
    expect(await step.getByLabel(translator.translate('workspaces.notes.useExistingFiles')).count()).toBe(0);
  }

  private article(): Locator {
    return this.page.locator('main article');
  }
}

/** Playwright sends a key as written, while a keyboard sends a letter in lower case without Shift. */
function keysFor(shortcut: string): string {
  const parts = shortcut.replace('Ctrl', 'Control').split('+');
  const key = parts.pop() ?? '';
  const isUnshiftedLetter = /^[A-Z]$/.test(key) && !parts.includes('Shift');
  return [...parts, isUnshiftedLetter ? key.toLowerCase() : key].join('+');
}

function trimmed(texts: readonly string[]): string[] {
  return texts.map((text) => text.trim());
}
