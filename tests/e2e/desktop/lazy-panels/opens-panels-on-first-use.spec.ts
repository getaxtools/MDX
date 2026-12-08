import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTranslator, type MessageKey } from '@mdx/i18n';
import { ControlWheelPage } from '../../pages/ControlWheelPage';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { PromptInjectionPanelPage } from '../../pages/PromptInjectionPanelPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const DOCUMENT = 'reading.md';
const translator = createTranslator();

const DIALOGS_BY_SHORTCUT: readonly { readonly shortcut: string; readonly titleKey: MessageKey }[] = [
  { shortcut: 'Ctrl+,', titleKey: 'settings.title' },
  { shortcut: 'Ctrl+Alt+V', titleKey: 'tablePaste.title' },
  { shortcut: 'F1', titleKey: 'menu.help.keyboardShortcuts' },
];

const DIALOGS_BY_COMMAND: readonly { readonly commandKey: MessageKey; readonly titleKey: MessageKey }[] = [
  { commandKey: 'menu.help.about', titleKey: 'about.title' },
  { commandKey: 'menu.file.openWebAddress', titleKey: 'openWebAddress.title' },
  { commandKey: 'wordGoal.set', titleKey: 'wordGoal.title' },
];

const NOTES_DIALOGS_BY_COMMAND: readonly {
  readonly commandKey: MessageKey;
  readonly titleKey: MessageKey;
}[] = [
  { commandKey: 'notes.fromTemplate', titleKey: 'notes.templates.title' },
  { commandKey: 'notes.tree.showTrash', titleKey: 'notes.trash.title' },
];

describe('Panels that load on first use', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    writeFileSync(workspace.documentPath(DOCUMENT), '# Reading\n\n## First part\n\nSome words.\n');
    app = await DesktopApp.launch({ workspace, documentFileNames: [DOCUMENT] });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForDocumentHeading('Reading');
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  async function waitForDialog(titleKey: MessageKey): Promise<void> {
    const title = translator.translate(titleKey).replace(/…$/, '');
    await app.browser.waitUntil(async () => {
      const dialog = app.browser.$('[role="dialog"]');
      return (await dialog.isDisplayed()) && (await dialog.getText()).includes(title);
    });
  }

  async function closeDialog(): Promise<void> {
    await mainWindow.pressShortcut('Escape');
    await app.browser.$('[role="dialog"]').waitForExist({ reverse: true });
  }

  async function turnOnNotes(): Promise<void> {
    const controlWheel = new ControlWheelPage(app.browser, mainWindow);
    await controlWheel.openControlWheel();
    await controlWheel.openKindSettings();
    await controlWheel.setKindEnabled('Notes', true);
    await controlWheel.pressInWheel('Escape');
    await controlWheel.pressInWheel('Escape');
    await app.browser.waitUntil(async () => !(await controlWheel.isOpen()));
  }

  async function createNotesWorkspace(name: string): Promise<void> {
    await mainWindow.searchInCommandPalette('>New Workspace…');
    await mainWindow.waitForCommandPaletteOption('New Workspace…');
    await mainWindow.pressShortcut('Enter');
    const dialog = app.browser.$('[role="dialog"]');
    await dialog.$('input#workspace-name').setValue(name);
    await mainWindow.chooseOption('[role="dialog"] select#workspace-kind', 'notes');
    await dialog.$('[role="group"][aria-labelledby="notes-location-label"] code').waitForDisplayed();
    await mainWindow.confirmNotesFolder({ holdsFiles: false });
    await dialog.$('button=Create').click();
    await app.browser.waitUntil(async () => (await mainWindow.windowTitle()) === `${name} - MDX`);
  }

  it('keeps the keys typed before the command palette arrives', async () => {
    const wasLoading = await app.browser.execute(async () => {
      const press = (init: KeyboardEventInit) =>
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }),
        );
      const isLoading = () => document.querySelector('[aria-busy="true"]') !== null;
      press({ key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true });
      for (let turn = 0; turn < 20 && !isLoading(); turn += 1) await Promise.resolve();
      const isCoverShown = isLoading();
      for (const letter of ['a', 'b', 'o', 'u', 't'])
        press({ key: letter, code: `Key${letter.toUpperCase()}` });
      return isCoverShown;
    });

    expect(wasLoading).toBe(true);
    const searchBox = app.browser.$('[role="dialog"] [role="combobox"]');
    await searchBox.waitForDisplayed();
    await app.browser.waitUntil(async () => (await searchBox.getValue()) === 'about');
    expect(await app.browser.execute(() => document.activeElement?.getAttribute('role'))).toBe('combobox');
  });

  it('shows Settings when opening Settings for the first time, and gives focus back when it closes', async () => {
    await app.browser.execute(() => document.activeElement?.setAttribute('data-focused-before', ''));

    await mainWindow.pressShortcut('Ctrl+,');
    await waitForDialog('settings.title');
    await closeDialog();

    expect(await app.browser.execute(() => document.activeElement?.hasAttribute('data-focused-before'))).toBe(
      true,
    );
  });

  it('opens each dialog the first time it is asked for, and closes it again', async () => {
    for (const { shortcut, titleKey } of DIALOGS_BY_SHORTCUT) {
      await mainWindow.pressShortcut(shortcut);
      await waitForDialog(titleKey);
      await closeDialog();
    }
    for (const { commandKey, titleKey } of DIALOGS_BY_COMMAND) {
      const commandName = translator.translate(commandKey).replace(/…$/, '');
      await mainWindow.searchInCommandPalette(`>${commandName}`);
      await mainWindow.waitForCommandPaletteOption(commandName);
      await mainWindow.pressShortcut('Enter');
      await waitForDialog(titleKey);
      await closeDialog();
    }
  });

  it('opens each workspace and Notes dialog the first time it is asked for', async () => {
    await mainWindow.pressShortcut('Ctrl+Alt+W');
    await app.browser.$('[role="dialog"] [role="combobox"]').waitForDisplayed();
    await closeDialog();
    await turnOnNotes();
    await createNotesWorkspace('Journal');

    for (const { commandKey, titleKey } of NOTES_DIALOGS_BY_COMMAND) {
      const commandName = translator.translate(commandKey).replace(/…$/, '');
      await mainWindow.searchInCommandPalette(`>${commandName}`);
      await mainWindow.waitForCommandPaletteOption(commandName);
      await mainWindow.pressShortcut('Enter');
      await waitForDialog(titleKey);
      await closeDialog();
    }
  });

  it('shows the kind choices when the gear of the kind bar is used for the first time', async () => {
    const controlWheel = new ControlWheelPage(app.browser, mainWindow);

    await controlWheel.openKindSettingsFromKindBar();

    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('opens each side bar panel the first time it is asked for', async () => {
    await mainWindow.pressShortcut('Ctrl+Shift+F');
    await app.browser.$('section[aria-labelledby="folder-search-heading"]').waitForDisplayed();

    await mainWindow.pressShortcut('Ctrl+Shift+O');
    await app.browser.$('nav[aria-labelledby="outline-heading"]').waitForDisplayed();

    await new PromptInjectionPanelPage(app.browser).runCheckFromCommandPalette();
  });
});
