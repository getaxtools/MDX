import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebProtectedNotesPage } from '../../pages/WebProtectedNotesPage';
import { WebApp } from '../../support/WebApp';

const MINUTE_MS = 60_000;
const PASSWORD = 'correct horse battery';

describe('the idle lock of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let protectedNotes: WebProtectedNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      fakeClock: {},
      protectedSection: {
        password: PASSWORD,
        notes: [{ title: 'Bank details', text: 'PIN 4821' }],
        isUnlocked: true,
      },
    });
    mainWindow = new WebMainWindowPage(app.page);
    protectedNotes = new WebProtectedNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await protectedNotes.createNotesWorkspace('Journal');
    await protectedNotes.waitForState('protectedNotes.section.unlocked');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('leaves the section unlocked before the default ten minutes have passed', async () => {
    await app.advanceTime(9 * MINUTE_MS);

    expect((await app.protectedSectionStatus()).isUnlocked).toBe(true);
  });

  it('locks the section once ten minutes have passed with no input', async () => {
    await app.advanceTime(11 * MINUTE_MS);

    await protectedNotes.waitForState('protectedNotes.section.locked');
    expect((await app.protectedSectionStatus()).isUnlocked).toBe(false);
  });

  it('counts the idle time again from the last input', async () => {
    await app.advanceTime(8 * MINUTE_MS);
    await mainWindow.pressShortcut('Shift');
    await app.advanceTime(8 * MINUTE_MS);
    expect((await app.protectedSectionStatus()).isUnlocked).toBe(true);

    await app.advanceTime(3 * MINUTE_MS);

    await protectedNotes.waitForState('protectedNotes.section.locked');
  });

  it('counts the idle time again from an unlock that came with no input', async () => {
    await app.advanceTime(11 * MINUTE_MS);
    await protectedNotes.waitForState('protectedNotes.section.locked');
    await app.advanceTime(4 * MINUTE_MS);

    await app.unlockProtectedSectionWithoutInput(PASSWORD);
    await app.advanceTime(8 * MINUTE_MS);

    expect((await app.protectedSectionStatus()).isUnlocked).toBe(true);
    await app.advanceTime(3 * MINUTE_MS);
    await expect.poll(async () => (await app.protectedSectionStatus()).isUnlocked).toBe(false);
  });
});
