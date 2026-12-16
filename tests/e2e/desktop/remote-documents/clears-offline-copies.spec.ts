import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { GUIDE_ADDRESS, WebDocumentPage } from '../../pages/WebDocumentPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('offline copies of web documents in Settings', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.emptyStateText();
    await new WebDocumentPage(app.browser, mainWindow).openFromPalette(GUIDE_ADDRESS);
    await mainWindow.waitForDocumentHeading('Guide');
    await app.browser.waitUntil(() => offlineCopies().length > 0);
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  function offlineCopies(): string[] {
    const folder = join(workspace.profileFolder, 'Cache', 'remote');
    return existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String) : [];
  }

  async function openSettings(): Promise<void> {
    await mainWindow.pressShortcut('Ctrl+,');
    await app.browser.$('button=Clear Cached Web Documents').waitForDisplayed();
  }

  it('clear only offline copies: the button removes the copies and shows their size first', async () => {
    await openSettings();
    const size = app.browser.$('p*=Offline copies of web documents:');
    expect(await size.getText()).toContain('in 1 copy');
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);

    await app.browser.$('button=Clear Cached Web Documents').click();

    await app.browser.$('p*=Recent files, favourites and settings are kept.').waitForDisplayed();
    await app.browser.waitUntil(async () => (await size.getText()).includes('in 0 copies'));
    expect(offlineCopies()).toEqual([]);
  });

  it('Clear All Data removes the offline copies too', async () => {
    await openSettings();
    await app.browser.$('button=Clear All Data…').click();
    const question = app.browser.$('[role="alertdialog"]');
    await question.waitForDisplayed();
    await question.$('button=Clear All Data').click();

    await app.browser.waitUntil(() => offlineCopies().length === 0);
  });
});
