import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const FILLER_PARAGRAPHS = 40;

/** A plan long enough that its last heading is out of view until the link scrolls to it. */
function longPlan(): string {
  const filler = Array.from({ length: FILLER_PARAGRAPHS }, (_, index) => `Paragraph ${String(index + 1)}.`);
  return ['# Plan', '', ...filler.flatMap((line) => [line, '']), '## Next Steps', '', 'Ship it.', ''].join(
    '\n',
  );
}

describe('wiki-links between notes', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      notes: {
        'Inbox.md': '# Inbox\n\nSee [[Plan#Next Steps|the next steps]] and [[Budget]].\n',
        'Projects/Plan.md': longPlan(),
      },
    });
    mainWindow = new WebMainWindowPage(app.page);
    const notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
    await notesPage.openNote('Inbox');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('activating a wiki-link opens the heading', async () => {
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.clickDocumentLink('the next steps');

    await mainWindow.waitForActiveTab('Plan.md');
    await expect.poll(() => mainWindow.focusedElementText()).toBe('Next Steps');
    expect(await mainWindow.documentScrollTop()).toBeGreaterThan(0);
  });

  it('an unresolved link creates the note next to the linking note', async () => {
    await app.page.locator('main article .wiki-link-unresolved').click();
    await mainWindow.waitForNotice('notes.links.missing', { name: 'Budget' });
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.clickNoticeAction('notes.links.create');

    await mainWindow.waitForActiveTab('Budget.md');
    expect(await app.noteText('Budget.md')).toBeDefined();
  });
});
