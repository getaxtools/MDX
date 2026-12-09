import { createTranslator } from '@mdx/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebProtectedNotesPage } from '../../pages/WebProtectedNotesPage';
import { WebApp } from '../../support/WebApp';

const PASSWORD = 'correct horse battery';
/** A minute after the last input, plus the delay in reporting input and some margin. */
const IDLE_LOCK_ADVANCE_MS = 75_000;
const translator = createTranslator();

describe('locking a protected section when the app is idle', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let protectedNotes: WebProtectedNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch({ fakeClock: {} });
    mainWindow = new WebMainWindowPage(app.page);
    protectedNotes = new WebProtectedNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await protectedNotes.createNotesWorkspace('Journal');
    await protectedNotes.setUp(PASSWORD);
  });

  afterEach(async () => {
    await app.quit();
  });

  async function chooseTheShortestIdleTime(): Promise<void> {
    await mainWindow.pressShortcut('Ctrl+,');
    const dialog = app.page.getByRole('dialog');
    await dialog.waitFor();
    const minutesBox = dialog.locator('input#setting-protectedIdleLock');
    await minutesBox.fill('1');
    await minutesBox.press('Tab');
    await expect.poll(() => minutesBox.inputValue()).toBe('1');
    await mainWindow.pressShortcut('Escape');
    await dialog.waitFor({ state: 'detached' });
  }

  async function waitForTheIdleLock(): Promise<void> {
    await app.advanceTime(IDLE_LOCK_ADVANCE_MS);
    await mainWindow.waitForTabs([]);
    await protectedNotes.waitForState('protectedNotes.section.locked');
  }

  it('idle lock closes protected tabs after the idle time chosen in Settings', async () => {
    await protectedNotes.createNote('Bank details');
    await mainWindow.waitForTabs(['Bank details']);
    await chooseTheShortestIdleTime();

    await waitForTheIdleLock();

    expect(await mainWindow.statusBar().innerText()).not.toContain(
      translator.translate('protectedNotes.status.unlocked'),
    );
  });

  it('unsaved edits on auto-lock are in the note after unlocking again', async () => {
    await protectedNotes.createNote('Bank details');
    await chooseTheShortestIdleTime();
    await mainWindow.typeAtEndOfDocument('PIN 4821');
    await mainWindow.waitForUnsavedTab('Bank details');

    await waitForTheIdleLock();
    await protectedNotes.unlock(PASSWORD);
    await protectedNotes.waitForNoteTitles(['Bank details']);
    await protectedNotes.openNote('Bank details');

    expect(await mainWindow.documentText()).toContain('PIN 4821');
  });
});
