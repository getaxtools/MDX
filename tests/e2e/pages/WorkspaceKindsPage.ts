import { createTranslator, type MessageKey } from '@mdx/i18n';
import type { ChainablePromiseElement } from 'webdriverio';
import type { MainWindowPage } from './MainWindowPage';

const translator = createTranslator();
const PAGE_SELECTOR = 'main[aria-labelledby="kinds-page-heading"]';
const CHOOSE_WORKSPACE_KINDS = translator.translate('workspaceKinds.choose');

export class WorkspaceKindsPage {
  constructor(
    private readonly browser: WebdriverIO.Browser,
    private readonly mainWindow: MainWindowPage,
  ) {}

  page(): ChainablePromiseElement {
    return this.browser.$(PAGE_SELECTOR);
  }

  async openFromCommandPalette(): Promise<void> {
    await this.mainWindow.searchInCommandPalette(`>${CHOOSE_WORKSPACE_KINDS}`);
    await this.mainWindow.waitForCommandPaletteOption(CHOOSE_WORKSPACE_KINDS);
    await this.mainWindow.pressShortcut('Enter');
    await this.page().waitForDisplayed();
  }

  async waitUntilClosed(): Promise<void> {
    await this.page().waitForExist({ reverse: true });
  }

  async turnOnKind(name: string): Promise<void> {
    const kindSwitch = await this.controlWithText(
      '[role="switch"]',
      translator.translate('workspaceKinds.page.switch', { kind: name }),
    );
    await this.browser.execute((target) => target.click(), kindSwitch);
    await this.browser.waitUntil(async () => (await kindSwitch.getAttribute('aria-checked')) === 'true', {
      timeoutMsg: `The "${name}" switch did not turn on`,
    });
  }

  async chooseKind(name: string): Promise<void> {
    const card = await this.controlWithText('button[aria-pressed]', name);
    await this.browser.execute((target) => target.click(), card);
  }

  async isKindActive(name: string): Promise<boolean> {
    const card = await this.controlWithText('button[aria-pressed]', name);
    return (await card.getAttribute('aria-pressed')) === 'true';
  }

  async waitForAnnouncement(messageKey: MessageKey, values: Record<string, string>): Promise<void> {
    const announcement = translator.translate(messageKey, values);
    const status = this.page().$('[role="status"]');
    await this.browser.waitUntil(
      async () => String(await status.getProperty('textContent')).trim() === announcement,
      { timeoutMsg: `The workspace kinds page did not announce "${announcement}"` },
    );
  }

  private async controlWithText(selector: string, text: string): Promise<WebdriverIO.Element> {
    const controls = await this.page()
      .$$(selector)
      .filter(async (candidate) => String(await candidate.getProperty('textContent')).trim() === text);
    const [control] = controls;
    if (!control) throw new Error(`No control "${text}" on the workspace kinds page`);
    return control;
  }
}
