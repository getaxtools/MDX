import { createTranslator } from '@mdx/i18n';
import type { Locator } from 'playwright-core';
import { expect } from 'vitest';
import type { WebMainWindowPage } from './WebMainWindowPage';

const translator = createTranslator();

/** The findings panel of the prompt injection check, in the side bar. */
export class WebPromptInjectionPanelPage {
  constructor(private readonly mainWindow: WebMainWindowPage) {}

  panel(): Locator {
    return this.mainWindow.page.locator('section[aria-labelledby="prompt-injection-heading"]');
  }

  /** The status bar badge; it exists only once the shown document has been checked. */
  badge(): Locator {
    return this.mainWindow.page.locator('footer .injection-badge');
  }

  async badgeName(): Promise<string> {
    return (await this.badge().getAttribute('aria-label')) ?? '';
  }

  async ignoreFinding(ruleTitle: string, line: number): Promise<void> {
    const name = translator.translate('promptInjection.finding.ignoreLabel', { rule: ruleTitle, line });
    await this.panel()
      .locator(`button[aria-label="${name}"]`)
      .evaluate((button: HTMLElement) => button.click());
  }

  async waitForIgnoredCount(count: number): Promise<void> {
    const text = translator.translate('promptInjection.panel.ignoredCount', { count });
    await this.panel().locator('span', { hasText: text }).waitFor();
  }

  async runCheckFromCommandPalette(): Promise<void> {
    await this.mainWindow.runCommandFromPalette(translator.translate('promptInjection.command.check'));
    await this.panel().waitFor();
  }

  async toggleHiddenCharactersFromCommandPalette(): Promise<void> {
    const commandName = translator.translate('promptInjection.hiddenCharacters.toggle');
    await this.mainWindow.runCommandFromPalette(commandName);
  }

  hiddenCharactersToggle(): Locator {
    const name = translator.translate('promptInjection.hiddenCharacters.panelToggle');
    return this.panel().getByRole('button', { name, exact: true });
  }

  /** The accessible names of the hidden character markers in the rendered document. */
  async previewMarkerNames(): Promise<string[]> {
    const markers = await this.mainWindow.page.locator('main article .mdx-hidden-character').all();
    return Promise.all(markers.map(async (marker) => (await marker.getAttribute('aria-label')) ?? ''));
  }

  async waitForSummary(expectedPart: string): Promise<void> {
    await expect.poll(() => this.panel().locator('.summary').innerText()).toContain(expectedPart);
  }

  async ruleTitles(): Promise<string[]> {
    const titles = await this.panel().locator('li.finding .rule').allInnerTexts();
    return titles.map((title) => title.trim());
  }

  async activateFinding(ruleTitle: string): Promise<void> {
    const rule = this.mainWindow.page.locator('.rule', { hasText: ruleTitle });
    await this.panel().locator('li.finding > button').filter({ has: rule }).click();
  }

  /** The live region is visually hidden, so its text is read from the page rather than the screen. */
  async announcement(): Promise<string | null> {
    return this.panel().getByRole('status').textContent();
  }

  async outlinedSourceText(): Promise<string> {
    return this.mainWindow.page.evaluate(() => {
      const highlight = CSS.highlights.get('mdx-source-range');
      const [range] = highlight ? [...highlight] : [];
      return range instanceof Range ? range.toString() : '';
    });
  }
}
