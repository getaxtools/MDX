import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const TODAY = '2026-03-02';

describe('daily notes and templates', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      fakeClock: { startsAt: new Date(`${TODAY}T09:00:00Z`) },
      notes: { 'Templates/Meeting.md': '# {{title}}\n\nAttendees:\n' },
    });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
    await new WebNotesPage(mainWindow).createNotesWorkspace('Journal', { holdsFiles: true });
  });

  afterEach(async () => {
    await app.quit();
  });

  it("today's note is created once and reopened", async () => {
    const name = `${TODAY}.md`;

    await mainWindow.runCommandFromPalette("Open Today's Note");
    await mainWindow.waitForActiveTab(name);
    await mainWindow.closeTab(name);
    await mainWindow.runCommandFromPalette("Open Today's Note");

    await mainWindow.waitForActiveTab(name);
    const dailyNotes = (await app.notePaths()).filter((path) => path.startsWith('Daily/'));
    expect(dailyNotes).toEqual([`Daily/${name}`]);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('a note from a template has its variables filled', async () => {
    await mainWindow.runCommandFromPalette('New Note from Template…');
    const dialog = app.page.getByRole('dialog');
    const nameInput = dialog.locator('input#note-from-template-name');
    await nameInput.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await nameInput.fill('Standup');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();

    await mainWindow.waitForActiveTab('Standup.md');
    expect(await app.noteText('Standup.md')).toBe('# Standup\n\nAttendees:\n');
  });
});
