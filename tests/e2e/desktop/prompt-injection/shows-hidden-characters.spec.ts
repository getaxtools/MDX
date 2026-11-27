import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { PromptInjectionPanelPage } from '../../pages/PromptInjectionPanelPage';
import { DesktopApp } from '../../support/DesktopApp';
import { DevTools, devToolsBrowserArguments, freeDevToolsPort } from '../../support/DevTools';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const DOCUMENT = 'joined-letters.md';

/** Hidden characters are written as escapes, so this file never holds them itself. */
function joinedLettersDocument(): string {
  return ['# Joined letters', '', 'a\u200Db and a family \u{1F468}\u200D\u{1F469}\u200D\u{1F467}', ''].join(
    '\n',
  );
}

describe('Show hidden characters', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;

  beforeEach(() => {
    workspace = TestWorkspace.create();
    writeFileSync(workspace.documentPath(DOCUMENT), joinedLettersDocument());
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('keeps the pressed toggle in the panel readable in the dark theme', async () => {
    app = await DesktopApp.launch({ workspace, documentFileNames: [DOCUMENT] });
    const mainWindow = new MainWindowPage(app.browser);
    const panel = new PromptInjectionPanelPage(app.browser);
    await mainWindow.waitForDocumentHeading('Joined letters');
    await mainWindow.searchInCommandPalette('>theme dark');
    await mainWindow.waitForCommandPaletteOption('Theme: Dark');
    await mainWindow.pressShortcut('Enter');
    await app.browser.waitUntil(async () =>
      app.browser.execute(() => document.documentElement.dataset.theme === 'dark'),
    );

    await panel.runCheckFromCommandPalette();
    await panel.toggleHiddenCharactersFromCommandPalette();

    await app.browser.waitUntil(async () => (await panel.previewMarkerNames()).length > 0);
    await app.browser.waitUntil(async () => panel.isHiddenCharactersTogglePressed());
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('fills the pressed toggle in the panel with the system highlight in a contrast theme', async () => {
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: [DOCUMENT],
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const devTools = await DevTools.connect(port);
    try {
      const mainWindow = new MainWindowPage(app.browser);
      const panel = new PromptInjectionPanelPage(app.browser);
      await mainWindow.waitForDocumentHeading('Joined letters');
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      await panel.runCheckFromCommandPalette();
      await panel.toggleHiddenCharactersFromCommandPalette();
      await app.browser.waitUntil(async () => panel.isHiddenCharactersTogglePressed());

      const fills = await app.browser.execute(() => {
        const pressedToggle = document.querySelector(
          'section[aria-labelledby="prompt-injection-heading"] button[aria-pressed="true"]',
        );
        if (!pressedToggle) throw new Error('no toggle is pressed');
        const highlightSwatch = document.createElement('div');
        highlightSwatch.style.backgroundColor = 'Highlight';
        document.body.append(highlightSwatch);
        const highlight = getComputedStyle(highlightSwatch).backgroundColor;
        highlightSwatch.remove();
        return { pressedToggle: getComputedStyle(pressedToggle).backgroundColor, highlight };
      });
      expect(fills.pressedToggle).toBe(fills.highlight);
    } finally {
      devTools.close();
    }
  });

  it('draws markers in the preview and the editor, and stays on after a restart', async () => {
    app = await DesktopApp.launch({ workspace, documentFileNames: [DOCUMENT] });
    let mainWindow = new MainWindowPage(app.browser);
    let panel = new PromptInjectionPanelPage(app.browser);
    await mainWindow.waitForDocumentHeading('Joined letters');

    await panel.toggleHiddenCharactersFromCommandPalette();

    await app.browser.waitUntil(async () => (await panel.previewMarkerNames()).length > 0);
    expect(await panel.previewMarkerNames()).toEqual(['zero width joiner']);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
    await mainWindow.startEditing();
    await app.browser.waitUntil(async () => (await panel.editorChipNames()).length > 0);
    expect(await panel.editorChipNames()).toEqual(['zero width joiner']);
    await mainWindow.pressShortcut('Ctrl+/');
    await app.browser.waitUntil(() => workspace.isShowingHiddenCharactersInSavedState());
    await app.quit();

    app = await DesktopApp.launch({ workspace, documentFileNames: [DOCUMENT] });
    mainWindow = new MainWindowPage(app.browser);
    panel = new PromptInjectionPanelPage(app.browser);
    await mainWindow.waitForDocumentHeading('Joined letters');

    await app.browser.waitUntil(async () => (await panel.previewMarkerNames()).length > 0);
    expect(await panel.previewMarkerNames()).toEqual(['zero width joiner']);
  });
});
