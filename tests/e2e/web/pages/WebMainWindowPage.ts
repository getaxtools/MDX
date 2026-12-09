import { createTranslator, type MessageKey } from '@mdx/i18n';
import type { Locator, Page } from 'playwright-core';
import { expect } from 'vitest';

const translator = createTranslator();

/** What a paste carries: any of the kinds the clipboard hands to a page. */
export interface PastedContents {
  readonly text?: string;
  readonly html?: string;
  /** The bytes of a PNG picture. */
  readonly pictureBytes?: readonly number[];
}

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

  tab(fileName: string): Locator {
    return this.page.getByRole('tab').filter({ hasText: fileName });
  }

  async openContextMenuOn(element: Locator): Promise<void> {
    await element.click({ button: 'right' });
  }

  async chooseMenuItem(labelKey: MessageKey, values?: Record<string, string>): Promise<void> {
    const label = translator.translate(labelKey, values);
    await this.page.getByRole('menu').getByRole('menuitem', { name: label }).click();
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

  async emptyStateText(): Promise<string> {
    return this.page.locator('main p').first().innerText();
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

  async toggleFavourite(): Promise<void> {
    await this.toolbarButton('favourites.toggle').click();
  }

  async isActiveTabFavourite(): Promise<boolean> {
    return (await this.toolbarButton('favourites.toggle').getAttribute('aria-pressed')) === 'true';
  }

  async favouriteNames(): Promise<string[]> {
    return this.sidebarEntryNames('favourites.sidebar.title');
  }

  async waitForFavourites(expectedNames: readonly string[]): Promise<void> {
    await expect.poll(() => this.favouriteNames()).toEqual(expectedNames);
  }

  async openFavourite(name: string): Promise<void> {
    await this.treeItem('favourites.sidebar.title', name).click();
  }

  async recentFileNames(): Promise<string[]> {
    return this.sidebarEntryNames('recentFiles.title');
  }

  async openRecentFile(fileName: string): Promise<void> {
    await this.treeItem('recentFiles.title', fileName).click();
  }

  /** Opens the command palette, waits for a command to be offered and closes the palette again. */
  async waitForPaletteCommand(commandName: string): Promise<void> {
    await this.pressShortcut('Ctrl+Shift+P');
    const palette = this.page.getByRole('dialog');
    await palette.getByRole('combobox').fill(`>${commandName}`);
    await palette.getByRole('option', { name: commandName }).first().waitFor();
    await this.pressShortcut('Escape');
  }

  /** The question the app asks before it opens the workspace a workspace file describes. */
  workspaceFileConfirmation(workspaceName: string): Locator {
    return this.page.getByRole('dialog').filter({
      has: this.page.getByRole('heading', { name: `Open the workspace ${workspaceName}?` }),
    });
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

  async waitForExplorerFolderEntries(folderName: string, expectedNames: readonly string[]): Promise<void> {
    const entries = this.treeItem('explorer.folders.title', folderName)
      .first()
      .locator('xpath=./following-sibling::ul/li/div[@role="treeitem"]');
    await expect.poll(async () => trimmed(await entries.allInnerTexts())).toEqual(expectedNames);
  }

  async focusExplorerFolder(name: string): Promise<void> {
    await this.treeItem('explorer.folders.title', name).first().focus();
  }

  async focusedTreeItemName(): Promise<string> {
    return this.page.evaluate(() => document.activeElement?.textContent.trim() ?? '');
  }

  selectedExplorerEntry(name: string): Locator {
    return this.sidebarSection('explorer.folders.title')
      .locator('div[role="treeitem"][aria-selected="true"]', { hasText: name })
      .first();
  }

  async waitForSelectedExplorerEntry(name: string): Promise<void> {
    await this.selectedExplorerEntry(name).waitFor();
  }

  async expandFavouriteFolder(name: string): Promise<void> {
    const folder = this.treeItem('favourites.sidebar.title', name).first();
    if ((await folder.getAttribute('aria-expanded')) !== 'true') await folder.click();
  }

  async waitForFavouriteFolderEntries(folderName: string, expectedNames: readonly string[]): Promise<void> {
    const entries = this.treeItem('favourites.sidebar.title', folderName)
      .first()
      .locator('xpath=./following-sibling::ul/li/div[@role="treeitem"]');
    await expect.poll(async () => trimmed(await entries.allInnerTexts())).toEqual(expectedNames);
  }

  async toggleExplorerSection(titleKey: MessageKey): Promise<void> {
    await this.sidebarSection(titleKey).locator('h2 button').click();
  }

  async isExplorerSectionExpanded(titleKey: MessageKey): Promise<boolean> {
    return (
      (await this.sidebarSection(titleKey).locator('h2 button').getAttribute('aria-expanded')) === 'true'
    );
  }

  /**
   * Waits until New Workspace has looked into the Notes folder, and checks that it asks nothing about
   * files in a folder without any.
   */
  async waitForEmptyNotesFolder(): Promise<void> {
    await this.confirmNotesFolder({ holdsFiles: false });
  }

  /**
   * Waits until New Workspace has looked into the Notes folder, checks that it asks about the files the
   * folder holds exactly when it holds any, and agrees to keep them.
   */
  async confirmNotesFolder({ holdsFiles }: { readonly holdsFiles: boolean }): Promise<void> {
    const step = this.page.locator('[role="dialog"] [role="group"][aria-labelledby="notes-location-label"]');
    await step.locator('code').waitFor();
    await expect.poll(() => step.getAttribute('aria-busy')).not.toBe('true');
    const agreement = step.getByLabel(translator.translate('workspaces.notes.useExistingFiles'));
    expect(await agreement.count()).toBe(holdsFiles ? 1 : 0);
    if (holdsFiles) await agreement.check();
  }

  async chooseTheme(label: string, themeId: string): Promise<void> {
    await this.runCommandFromPalette(`Theme: ${label}`, `theme ${label.toLowerCase()}`);
    await expect.poll(() => this.page.evaluate(() => document.documentElement.dataset.theme)).toBe(themeId);
  }

  statusBar(): Locator {
    return this.page.locator(`footer[aria-label="${translator.translate('statusBar.label')}"]`);
  }

  async waitForStatusBarText(expectedPart: string): Promise<void> {
    await expect.poll(() => this.statusBar().innerText()).toContain(expectedPart);
  }

  /** Opens the editor in Source, which Rich text, the mode of a new installation, is switched from. */
  async startEditing(): Promise<void> {
    await this.openEditor();
    const richText = this.page.locator('.cm-editor.cm-rich-text');
    if ((await richText.count()) === 0) return;
    await this.pressShortcut('Ctrl+/');
    await richText.waitFor({ state: 'detached' });
  }

  editorTextBox(): Locator {
    return this.page.locator('[role="textbox"][aria-label^="Source of"]');
  }

  /** Ctrl+/ between Rich text and Source, waiting for the editor to show the other mode. */
  async switchEditingMode(): Promise<void> {
    const wasRichText = await this.isEditorInRichText();
    await this.pressShortcut('Ctrl+/');
    await expect.poll(() => this.isEditorInRichText()).toBe(!wasRichText);
  }

  /** The editor marks Rich text with a class only; the mode has no role or accessible name of its own. */
  async isEditorInRichText(): Promise<boolean> {
    return (await this.page.locator('.cm-editor.cm-rich-text').count()) > 0;
  }

  async editorText(): Promise<string> {
    return this.editorTextBox().innerText();
  }

  /**
   * Sends the paste event the browser fires for the focused element, carrying what a copy in another
   * program would leave on the clipboard.
   */
  async pasteIntoFocusedElement({ text, html, pictureBytes }: PastedContents): Promise<void> {
    await this.page.evaluate(
      (contents) => {
        const transfer = new DataTransfer();
        if (contents.text !== undefined) transfer.setData('text/plain', contents.text);
        if (contents.html !== undefined) transfer.setData('text/html', contents.html);
        if (contents.pictureBytes)
          transfer.items.add(
            new File([new Uint8Array(contents.pictureBytes)], 'image.png', { type: 'image/png' }),
          );
        (document.activeElement ?? document.body).dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
        );
      },
      { text, html, pictureBytes },
    );
  }

  async typeAtEndOfDocument(text: string): Promise<void> {
    await this.editorTextBox().click();
    await this.pressShortcut('Ctrl+End');
    await this.page.keyboard.insertText(text);
  }

  /** How far the source editor is scrolled, and whether the keyboard focus is in its text. */
  async editorState(): Promise<{ readonly scrollTop: number; readonly hasFocus: boolean }> {
    return this.page.evaluate(() => ({
      scrollTop: document.querySelector('.cm-scroller')?.scrollTop ?? 0,
      hasFocus: Boolean(document.activeElement?.closest('.cm-content')),
    }));
  }

  async waitForSavedTab(fileName: string): Promise<void> {
    const activeTab = this.page.getByRole('tab', { selected: true }).filter({ hasText: fileName });
    await activeTab.waitFor();
    const unsaved = activeTab.filter({ hasText: translator.translate('tabs.status.unsavedHint') });
    await expect.poll(() => unsaved.count()).toBe(0);
  }

  /** Types into the focused text field the way an input method inserts text. */
  async typeInFocusedField(text: string): Promise<void> {
    await this.page.keyboard.insertText(text);
  }

  async waitForUnsavedTab(fileName: string): Promise<void> {
    const hint = translator.translate('tabs.status.unsavedHint');
    await this.page
      .getByRole('tab', { selected: true })
      .filter({ hasText: fileName })
      .filter({ hasText: hint })
      .waitFor();
  }

  async answerUnsavedChanges(labelKey: MessageKey): Promise<void> {
    await this.page
      .getByRole('alertdialog')
      .getByRole('button', { name: translator.translate(labelKey), exact: true })
      .click();
  }

  async waitForNotice(messageKey: MessageKey, values: Record<string, string>): Promise<void> {
    const message = translator.translate(messageKey, values);
    await this.page.locator('[aria-live="polite"] span', { hasText: message }).first().waitFor();
  }

  async clickNoticeAction(labelKey: MessageKey): Promise<void> {
    const label = translator.translate(labelKey);
    await this.page.locator('[aria-live="polite"]').getByRole('button', { name: label, exact: true }).click();
  }

  toolbarButton(labelKey: MessageKey): Locator {
    return this.page.getByRole('toolbar').locator(`button[aria-label="${translator.translate(labelKey)}"]`);
  }

  previewBesideEditor(): Locator {
    return this.page.locator(`section[aria-label="${translator.translate('editing.previewBeside.label')}"]`);
  }

  outline(): Locator {
    return this.page.locator('nav[aria-labelledby="outline-heading"]');
  }

  async showOutline(): Promise<void> {
    await this.pressShortcut('Ctrl+Shift+O');
    await this.outline().waitFor();
  }

  async chooseOutlineHeading(text: string): Promise<void> {
    await this.outline().getByRole('button', { name: text, exact: true }).click();
  }

  async waitForCurrentOutlineHeading(text: string): Promise<void> {
    await expect.poll(() => this.outline().locator('button[aria-current="location"]').innerText()).toBe(text);
  }

  /** Scrolls the document view to a place from 0 (top) to 1 (end). */
  async scrollDocumentTo(scrollRatio: number): Promise<void> {
    await this.page.evaluate((ratio) => {
      const area = document.querySelector('main');
      if (!area) return;
      area.scrollTop = ratio * (area.scrollHeight - area.clientHeight);
      area.dispatchEvent(new Event('scroll'));
    }, scrollRatio);
  }

  async documentScrollTop(): Promise<number> {
    return this.page.evaluate(() => document.querySelector('main')?.scrollTop ?? 0);
  }

  async waitForBacklinksHeading(expectedHeading: string): Promise<void> {
    const heading = this.page.locator('.backlinks > h2');
    await expect.poll(async () => (await heading.innerText()).trim()).toBe(expectedHeading);
  }

  /** Searches the folders (or the notes) for a query and lists the documents found, by name. */
  async searchedDocumentNames(query: string): Promise<string[]> {
    const input = this.page.getByRole('searchbox', { name: 'Search in folders' });
    if ((await input.inputValue()) !== query) await input.fill(query);
    await input.press('Enter');
    const status = this.page.locator('.folder-search .status');
    const searching = translator.translate('folderSearch.searching');
    await expect.poll(() => status.innerText()).not.toContain(searching);
    return trimmed(await this.page.locator('.folder-search .results .document').allInnerTexts());
  }

  async focusedElementText(): Promise<string> {
    return this.page.evaluate(() => document.activeElement?.textContent ?? '');
  }

  async clickDocumentLink(text: string): Promise<void> {
    await this.article().getByRole('link', { name: text, exact: true }).click();
  }

  splitter(labelKey: MessageKey): Locator {
    return this.page.locator(`[role="separator"][aria-label="${translator.translate(labelKey)}"]`);
  }

  async splitterValue(labelKey: MessageKey): Promise<number> {
    return Number(await this.splitter(labelKey).getAttribute('aria-valuenow'));
  }

  async dragSplitter(labelKey: MessageKey, movementPx: number): Promise<void> {
    const bounds = await this.splitter(labelKey).boundingBox();
    if (!bounds) throw new Error('The splitter is not shown');
    const start = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    await this.page.mouse.move(start.x, start.y);
    await this.page.mouse.down();
    await this.page.mouse.move(start.x + movementPx, start.y, { steps: 5 });
    await this.page.mouse.up();
  }

  private async sidebarEntryNames(titleKey: MessageKey): Promise<string[]> {
    const names = await this.sidebarSection(titleKey).locator('li > [role="treeitem"]').allInnerTexts();
    return names.map((name) => name.replace(/\s+/g, ' ').trim());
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
