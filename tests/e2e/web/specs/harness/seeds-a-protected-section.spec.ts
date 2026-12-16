import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebProtectedNotesPage } from '../../pages/WebProtectedNotesPage';
import { WebApp } from '../../support/WebApp';

const PASSWORD = 'correct horse battery';
const NOTES = [
  { title: 'Bank details', text: 'PIN 4821\n' },
  { title: 'Passport', text: 'Number 77\n' },
];

describe('the protected section seed of the browser harness', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  async function openJournal(): Promise<WebProtectedNotesPage> {
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
    const protectedNotes = new WebProtectedNotesPage(mainWindow);
    await protectedNotes.createNotesWorkspace('Journal');
    return protectedNotes;
  }

  it('leaves the section not set up when no seed is given', async () => {
    app = await WebApp.launch();

    const protectedNotes = await openJournal();

    expect(await app.protectedSectionStatus()).toEqual({
      isSetUp: false,
      isUnlocked: false,
      canUnlockOnThisPc: false,
    });
    const setUpButton = protectedNotes.section().getByRole('button', { name: 'Protect Notes…' });
    await expect.poll(() => setUpButton.isVisible()).toBe(true);
  });

  it('starts a seeded section locked, with no note listed', async () => {
    app = await WebApp.launch({ protectedSection: { password: PASSWORD, notes: NOTES } });

    const protectedNotes = await openJournal();

    await protectedNotes.waitForState('protectedNotes.section.locked');
    expect(await protectedNotes.noteTitles()).toEqual([]);
    expect(await app.protectedSectionStatus()).toEqual({
      isSetUp: true,
      isUnlocked: false,
      canUnlockOnThisPc: false,
    });
  });

  it('lists the seeded notes once the password opens the section', async () => {
    app = await WebApp.launch({ protectedSection: { password: PASSWORD, notes: NOTES } });
    const protectedNotes = await openJournal();

    await protectedNotes.unlock(PASSWORD);

    await protectedNotes.waitForNoteTitles(['Bank details', 'Passport']);
    await protectedNotes.openNote('Passport');
    expect(await new WebMainWindowPage(app.page).documentText()).toContain('Number 77');
  });

  it('starts an unlocked section when the seed says so', async () => {
    app = await WebApp.launch({ protectedSection: { password: PASSWORD, notes: NOTES, isUnlocked: true } });
    const protectedNotes = await openJournal();

    await protectedNotes.waitForState('protectedNotes.section.unlocked');
    await protectedNotes.waitForNoteTitles(['Bank details', 'Passport']);
  });

  it('lets a section the PC remembers unlock without a password', async () => {
    app = await WebApp.launch({ protectedSection: { password: PASSWORD, isRememberedOnThisPc: true } });
    const protectedNotes = await openJournal();

    await protectedNotes.waitForState('protectedNotes.section.locked');
    expect(await protectedNotes.hasPasswordField()).toBe(false);
    expect((await app.protectedSectionStatus()).canUnlockOnThisPc).toBe(true);
    await protectedNotes.unlockOnThisPc();

    await protectedNotes.waitForState('protectedNotes.section.unlocked');
  });

  it('refuses to restart over a protected section, which the restart would lose', async () => {
    app = await WebApp.launch({ protectedSection: { password: PASSWORD, isUnlocked: true } });
    await openJournal();

    await expect(app.restart()).rejects.toThrow('does not survive a restart');
  });
});
