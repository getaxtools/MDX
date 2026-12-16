import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('backlinks and tags', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({
      notes: {
        'Plan.md': '# Plan\n\nThe plan. #work\n',
        'Inbox.md': '# Inbox\n\nNothing linked yet.\n',
        'Work/Budget.md': '# Budget\n\nCosts. #work #money\n',
      },
    });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
    await new WebNotesPage(mainWindow).createNotesWorkspace('Journal', { holdsFiles: true });
  });

  afterEach(async () => {
    await app.quit();
  });

  it('choosing a tag lists its notes', async () => {
    const work = app.page.locator('[role="treeitem"][aria-label="work, 2 notes"]');
    await work.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await work.click();

    await expect
      .poll(async () =>
        (await app.page.locator('.folder-search .results .document').allInnerTexts())
          .map((name) => name.trim())
          .sort(),
      )
      .toEqual(['Budget.md', 'Plan.md']);
    expect(await app.page.getByRole('searchbox').inputValue()).toBe('tag:work');
  });
});
