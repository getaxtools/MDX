import { createTranslator, type MessageKey } from '@mdx/i18n';
import type { Locator } from 'playwright-core';
import { expect } from 'vitest';
import type { WebMainWindowPage } from './WebMainWindowPage';

const translator = createTranslator();
const PAGE_SELECTOR = 'main[aria-labelledby="kinds-page-heading"]';

export class WebWorkspaceKindsPage {
  constructor(private readonly mainWindow: WebMainWindowPage) {}

  page(): Locator {
    return this.mainWindow.page.locator(PAGE_SELECTOR);
  }

  async openFromCommandPalette(): Promise<void> {
    await this.mainWindow.runCommandFromPalette(translator.translate('workspaceKinds.choose'));
    await this.page().waitFor();
  }

  async openFromHomeButton(): Promise<void> {
    await this.pressHomeButton();
    await this.page().waitFor();
  }

  async pressHomeButton(): Promise<void> {
    await this.homeButton().click();
  }

  async isHomeButtonPressed(): Promise<boolean> {
    return (await this.homeButton().getAttribute('aria-pressed')) === 'true';
  }

  async goBack(
    messageKey: 'workspaceKinds.page.backToDocument' | 'workspaceKinds.page.backToWelcome',
  ): Promise<void> {
    await this.page()
      .getByRole('button', { name: translator.translate(messageKey), exact: true })
      .click();
  }

  async waitUntilClosed(): Promise<void> {
    await this.page().waitFor({ state: 'detached' });
  }

  async turnOnKind(name: string): Promise<void> {
    const kindSwitch = this.page().getByRole('switch', {
      name: translator.translate('workspaceKinds.page.switch', { kind: name }),
      exact: true,
    });
    await kindSwitch.click();
    await expect.poll(() => kindSwitch.getAttribute('aria-checked')).toBe('true');
  }

  async chooseKind(name: string): Promise<void> {
    await this.card(name).click();
  }

  async isKindActive(name: string): Promise<boolean> {
    return (await this.card(name).getAttribute('aria-pressed')) === 'true';
  }

  async waitForAnnouncement(messageKey: MessageKey, values: Record<string, string>): Promise<void> {
    const status = this.page().getByRole('status').first();
    await expect
      .poll(async () => (await status.textContent())?.trim())
      .toBe(translator.translate(messageKey, values));
  }

  private homeButton(): Locator {
    return this.mainWindow.page
      .getByRole('navigation', { name: translator.translate('activityBar.label') })
      .getByRole('button', { name: translator.translate('activityBar.workspaceKinds'), exact: true });
  }

  private card(name: string): Locator {
    return this.page()
      .locator('button[aria-pressed]')
      .filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) });
  }
}
