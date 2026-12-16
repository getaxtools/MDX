import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { WebApp, type WebLaunchOptions } from '../../support/WebApp';

const HOUR_MS = 60 * 60_000;
const UTC_MINUS_8 = 'Etc/GMT+8';
const UTC_PLUS_13 = 'Etc/GMT-13';

describe("the clock of the browser harness in a Notes workspace's daily notes", () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function openJournalAt(startsAt: string, options: Pick<WebLaunchOptions, 'timezoneId'> = {}) {
    app = await WebApp.launch({ fakeClock: { startsAt: new Date(startsAt) }, ...options });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
    await new WebNotesPage(mainWindow).createNotesWorkspace('Journal');
  }

  it("names today's note after the date the clock shows, in universal time", async () => {
    await openJournalAt('2026-03-02T23:30:00Z');

    await mainWindow.runCommandFromPalette("Open Today's Note");

    await mainWindow.waitForActiveTab('2026-03-02.md');
    expect(await app.notePaths()).toEqual(['Daily/2026-03-02.md']);
  });

  it("makes the next day's note once the clock has moved past midnight", async () => {
    await openJournalAt('2026-03-02T23:30:00Z');
    await app.advanceTime(HOUR_MS);

    await mainWindow.runCommandFromPalette("Open Today's Note");

    await mainWindow.waitForActiveTab('2026-03-03.md');
    expect(await app.notePaths()).toEqual(['Daily/2026-03-03.md']);
  });

  it("names today's note after the date where the user is, west of universal time", async () => {
    await openJournalAt('2026-03-02T03:30:00Z', { timezoneId: UTC_MINUS_8 });

    await mainWindow.runCommandFromPalette("Open Today's Note");

    await mainWindow.waitForActiveTab('2026-03-01.md');
    expect(await app.notePaths()).toEqual(['Daily/2026-03-01.md']);
  });

  it("names today's note after the date where the user is, east of universal time", async () => {
    await openJournalAt('2026-03-02T23:30:00Z', { timezoneId: UTC_PLUS_13 });

    await mainWindow.runCommandFromPalette("Open Today's Note");

    await mainWindow.waitForActiveTab('2026-03-03.md');
    expect(await app.notePaths()).toEqual(['Daily/2026-03-03.md']);
  });
});
