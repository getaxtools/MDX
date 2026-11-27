import { createTranslator } from '@mdx/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { ProtectedNotesPage } from '../../pages/ProtectedNotesPage';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

const PASSWORD = 'correct horse battery';
/** A minute after the last input, plus the save before the lock and some margin. */
const IDLE_LOCK_WAIT_MS = 135_000;
const SPEC_WITH_IDLE_WAIT_TIMEOUT_MS = 210_000;
const translator = createTranslator();

describe('locking a protected section when the app is idle', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let protectedNotes: ProtectedNotesPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace });
    mainWindow = new MainWindowPage(app.browser);
    protectedNotes = new ProtectedNotesPage(app.browser, mainWindow);
    await mainWindow.emptyStateText();
    await protectedNotes.createNotesWorkspace('Journal');
    await protectedNotes.setUp(PASSWORD);
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  async function chooseTheShortestIdleTime(): Promise<void> {
    await mainWindow.pressShortcut('Ctrl+,');
    const dialog = app.browser.$('[role="dialog"]');
    await dialog.waitForDisplayed();
    // The embedded driver types after the ten already in the box and never moves focus out of it,
    // so the minutes are put in and committed the way leaving the box does.
    await app.browser.execute(() => {
      const minutesBox = document.querySelector<HTMLInputElement>('input#setting-protectedIdleLock');
      if (!minutesBox) throw new Error('The idle time box is missing from Settings');
      minutesBox.value = '1';
      minutesBox.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await app.browser.waitUntil(
      async () => (await dialog.$('input#setting-protectedIdleLock').getValue()) === '1',
      { timeoutMsg: 'Settings did not keep the one minute idle time' },
    );
    await mainWindow.pressShortcut('Escape');
    await dialog.waitForDisplayed({ reverse: true });
  }

  async function waitForTheIdleLock(): Promise<void> {
    await app.browser.waitUntil(async () => (await mainWindow.tabNames()).length === 0, {
      timeout: IDLE_LOCK_WAIT_MS,
      interval: 1_000,
      timeoutMsg: 'The protected tab stayed open with no input for the idle time',
    });
    await protectedNotes.waitForState('protectedNotes.section.locked');
  }

  it(
    'idle lock closes protected tabs after the idle time chosen in Settings',
    async () => {
      await protectedNotes.createNote('Bank details');
      await mainWindow.waitForTabs(['Bank details']);
      await chooseTheShortestIdleTime();

      await waitForTheIdleLock();

      expect(await mainWindow.statusBarText()).not.toContain(
        translator.translate('protectedNotes.status.unlocked'),
      );
    },
    SPEC_WITH_IDLE_WAIT_TIMEOUT_MS,
  );

  it(
    'unsaved edits on auto-lock are in the note after unlocking again',
    async () => {
      await protectedNotes.createNote('Bank details');
      await chooseTheShortestIdleTime();
      await mainWindow.typeAtEndOfDocument('PIN 4821');
      await mainWindow.waitForUnsavedTab('Bank details');

      await waitForTheIdleLock();
      await protectedNotes.unlock(PASSWORD);
      await protectedNotes.waitForNoteTitles(['Bank details']);
      await protectedNotes.openNote('Bank details');

      expect(await mainWindow.documentText()).toContain('PIN 4821');
    },
    SPEC_WITH_IDLE_WAIT_TIMEOUT_MS,
  );
});
