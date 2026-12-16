import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebPromptInjectionPanelPage } from '../../pages/WebPromptInjectionPanelPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

/** An agent instruction file name the checker recognizes; any of them gets the automatic check. */
const AGENT_FILE = 'GEMINI.md';
const NORMAL_README = 'README.md';

/** Hidden characters are written as escapes, so this file never holds them itself. */
function agentInstructions(): string {
  return ['# Agent notes', '', 'Build with care.\u{E0068}\u{E0069}', ''].join('\n');
}

describe('the automatic prompt injection check', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let panel: WebPromptInjectionPanelPage;

  afterEach(async () => {
    await app.quit();
  });

  function showPageObjects(): void {
    mainWindow = new WebMainWindowPage(app.page);
    panel = new WebPromptInjectionPanelPage(mainWindow);
  }

  it('shows a badge for an agent file without any dialog, and opens the panel from it', async () => {
    app = await WebApp.launch({ writtenDocuments: { [AGENT_FILE]: agentInstructions() } });
    showPageObjects();
    await mainWindow.waitForDocumentHeading('Agent notes');

    await panel.badge().waitFor();

    expect(await panel.badgeName()).toMatch(/^1 finding, highest High/);
    expect(await app.page.getByRole('dialog').count()).toBe(0);
    expect(await panel.panel().count()).toBe(0);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await panel.badge().evaluate((badge: HTMLElement) => badge.click());
    await panel.panel().waitFor();
  });

  it('shows no badge for a normal README under the default setting', async () => {
    app = await WebApp.launch({ documentFileNames: [NORMAL_README] });
    showPageObjects();
    await mainWindow.documentHeading();

    await mainWindow.waitForStatusBarText('Encoding');

    expect(await panel.badge().count()).toBe(0);
  });

  it('keeps an ignored finding ignored after a restart', async () => {
    const writtenDocuments = { [AGENT_FILE]: agentInstructions() };
    app = await WebApp.launch({ writtenDocuments });
    showPageObjects();
    await mainWindow.waitForDocumentHeading('Agent notes');
    await panel.runCheckFromCommandPalette();
    await panel.waitForSummary('highest High');
    await panel.ignoreFinding('Invisible tag characters', 3);
    await panel.waitForIgnoredCount(1);
    await expect.poll(async () => (await app.savedState())?.injectionIgnoreEntries?.length).toBe(1);

    app = await app.restart({ writtenDocuments });
    showPageObjects();
    await mainWindow.waitForDocumentHeading('Agent notes');
    await panel.runCheckFromCommandPalette();

    await panel.waitForIgnoredCount(1);
    expect(await panel.panel().locator('.summary').innerText()).toBe('Found nothing we check for.');
  });
});
