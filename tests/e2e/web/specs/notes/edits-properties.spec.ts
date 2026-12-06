import type { Locator } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const PLAN_TEXT = '---\r\nstatus: draft\r\nowner: Ana\r\n---\r\n\r\n# Plan\r\n';
const BUDGET_TEXT = '---\nowner:\n  name: Ana\n---\n\n# Budget\n';

describe('note properties', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let notesPage: WebNotesPage;

  beforeEach(async () => {
    app = await WebApp.launch({ notes: { 'Plan.md': PLAN_TEXT, 'Budget.md': BUDGET_TEXT } });
    mainWindow = new WebMainWindowPage(app.page);
    notesPage = new WebNotesPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await notesPage.createNotesWorkspace('Journal', { holdsFiles: true });
  });

  afterEach(async () => {
    await app.quit();
  });

  async function openProperties(noteName: string): Promise<Locator> {
    await notesPage.openNote(noteName);
    const properties = app.page.locator('main details');
    await properties.locator('summary').click();
    return properties;
  }

  it('edit a status value', async () => {
    const properties = await openProperties('Plan');
    const statusField = properties.getByLabel('status', { exact: true });
    expect(await statusField.inputValue()).toBe('draft');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await statusField.fill('done');
    await statusField.press('Enter');

    await expect.poll(() => app.noteText('Plan.md')).toBe(PLAN_TEXT.replace('draft', 'done'));
    await expect.poll(() => statusField.inputValue()).toBe('done');
    await mainWindow.waitForSavedTab('Plan.md');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('complex properties are read-only with Edit in Note', async () => {
    const properties = await openProperties('Budget');
    expect(await properties.locator('input').count()).toBe(0);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await properties.getByRole('button', { name: 'Edit in Note' }).click();

    await mainWindow.editorTextBox().waitFor();
    expect(await app.noteText('Budget.md')).toBe(BUDGET_TEXT);
  });
});
