import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator, type MessageKey } from '@mdx/i18n';
import type { MainWindowPage } from './MainWindowPage';

const translator = createTranslator();

/** Where the UI test app, which answers web addresses from fixtures, writes each request it is asked. */
const FIXTURE_REQUEST_LOG_FILE = 'fixture-requests.log';

export const FIXTURE_HOST = 'fixtures.mdx.test';
export const GUIDE_ADDRESS = `https://${FIXTURE_HOST}/docs/guide.md`;
/** The document the guide links to with the relative link `setup.md`. */
export const SETUP_ADDRESS = `https://${FIXTURE_HOST}/docs/setup.md`;
export const GUIDE_FIXTURE = join(
  import.meta.dirname,
  ...['..', '..', 'fixtures', 'remote', FIXTURE_HOST, 'docs', 'guide.md'],
);

export interface FixtureRequest {
  readonly url: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
}

/** The requests the app made to the fixture sites, oldest first. */
export function fixtureRequests(profileFolder: string): FixtureRequest[] {
  const logFile = join(profileFolder, FIXTURE_REQUEST_LOG_FILE);
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as FixtureRequest);
}

export class WebDocumentPage {
  constructor(
    private readonly browser: WebdriverIO.Browser,
    private readonly mainWindow: MainWindowPage,
  ) {}

  async openWithDialog(address: string): Promise<void> {
    await this.mainWindow.searchInCommandPalette('>Open Web Address…');
    await this.mainWindow.waitForCommandPaletteOption('Open Web Address…');
    await this.mainWindow.pressShortcut('Enter');
    const dialog = this.browser.$('[role="dialog"]');
    await dialog.$('input#web-address').setValue(address);
    await dialog.$(`button=${translator.translate('openWebAddress.open')}`).click();
  }

  async openFromPalette(address: string): Promise<void> {
    await this.mainWindow.searchInCommandPalette(address);
    await this.mainWindow.waitForCommandPaletteOption(translator.translate('palette.openWebAddress'));
    await this.mainWindow.pressShortcut('Enter');
  }

  async waitForWebTab(fileName: string): Promise<void> {
    const marker = translator.translate('webDocument.marker');
    await this.browser
      .$(
        `.//*[@role="tab"][contains(normalize-space(.), "${fileName}")][.//span[normalize-space(.)="${marker}"]]`,
      )
      .waitForExist();
  }

  async clickStatusBarButton(labelKey: MessageKey): Promise<void> {
    const statusBar = this.browser.$(`footer[aria-label="${translator.translate('statusBar.label')}"]`);
    await statusBar.$(`button=${translator.translate(labelKey)}`).click();
  }

  /** The address the confirmation bar asks about, once the bar shows. */
  async addressToConfirm(): Promise<string> {
    const shown = this.confirmationBar().$('[data-testid="web-address-to-confirm"]');
    await shown.waitForExist();
    return shown.getText();
  }

  async answerAddressConfirmation(
    labelKey: 'webAddressConfirmation.open' | 'webAddressConfirmation.cancel',
  ): Promise<void> {
    const button = this.confirmationBar().$(`button=${translator.translate(labelKey)}`);
    await button.waitUntil(async () => (await button.getAttribute('aria-disabled')) !== 'true', {
      timeoutMsg: 'the confirmation button stayed inactive',
    });
    await button.click();
  }

  async waitForNoAddressToConfirm(): Promise<void> {
    await this.confirmationBar().waitForExist({ reverse: true });
  }

  private confirmationBar() {
    const question = translator.translate('webAddressConfirmation.question');
    return this.browser.$(`[role="region"][aria-label="${question}"]`);
  }

  /** For notices whose text holds a date or a path the test does not spell out in full. */
  async waitForNoticeStartingWith(text: string): Promise<void> {
    await this.browser
      .$(`.//*[@aria-live="polite"]//span[starts-with(normalize-space(.), "${text}")]`)
      .waitForExist();
  }
}
