import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MainWindowPage } from '../../pages/MainWindowPage';
import type { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';
import { openInboxNoteForEditing, suggestionLabels } from '../../support/WikiLinkSuggestions';

describe('wiki-link suggestions while editing a note', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let notesFolder: string;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    ({ app, mainWindow, notesFolder } = await openInboxNoteForEditing(workspace));
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('typing the start of a link suggests the matching notes', async () => {
    await mainWindow.typeAtEndOfDocument('[[pl');

    await app.browser.waitUntil(async () => (await suggestionLabels(app)).join() === 'Plan,Planning');
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('choosing a heading writes the link and closes the brackets', async () => {
    await mainWindow.typeAtEndOfDocument('[[Plan#go');
    await app.browser.waitUntil(async () => (await suggestionLabels(app)).join() === 'Goals');
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);

    await mainWindow.pressShortcut('Enter');
    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab('Inbox.md');
    expect(readFileSync(join(notesFolder, 'Inbox.md'), 'utf8')).toBe('# Inbox\n\nRead [[Plan#Goals]]');
  });
});
