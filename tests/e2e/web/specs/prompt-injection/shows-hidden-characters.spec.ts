import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebPromptInjectionPanelPage } from '../../pages/WebPromptInjectionPanelPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { WebApp } from '../../support/WebApp';

/** Hidden characters are written as escapes, so this file never holds them itself. */
function joinedLettersDocument(): string {
  return ['# Joined letters', '', 'a\u200Db and a family \u{1F468}\u200D\u{1F469}\u200D\u{1F467}', ''].join(
    '\n',
  );
}

describe('Show hidden characters', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let panel: WebPromptInjectionPanelPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { 'joined-letters.md': joinedLettersDocument() } });
    mainWindow = new WebMainWindowPage(app.page);
    panel = new WebPromptInjectionPanelPage(mainWindow);
    await mainWindow.waitForDocumentHeading('Joined letters');
  });

  afterEach(async () => {
    await app.quit();
  });

  async function checkAndShowHiddenCharacters(): Promise<void> {
    await panel.runCheckFromCommandPalette();
    await panel.toggleHiddenCharactersFromCommandPalette();
    await expect.poll(() => panel.hiddenCharactersToggle().getAttribute('aria-pressed')).toBe('true');
  }

  it('keeps the pressed toggle in the panel readable in the dark theme', async () => {
    await mainWindow.chooseTheme('Dark', 'dark');

    await checkAndShowHiddenCharacters();

    await expect.poll(() => panel.previewMarkerNames()).not.toEqual([]);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('fills the pressed toggle in the panel with the system highlight in a contrast theme', async () => {
    await app.page.emulateMedia({ forcedColors: 'active' });

    await checkAndShowHiddenCharacters();

    await waitForSystemHighlightFill(panel.hiddenCharactersToggle());
  });
});
