import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ControlWheelPage } from '../pages/ControlWheelPage';
import { MainWindowPage } from '../pages/MainWindowPage';
import { DesktopApp } from './DesktopApp';
import type { TestWorkspace } from './TestWorkspace';

const INDEX_WAIT_MS = 10_000;
export const SUGGESTIONS = '.cm-tooltip-autocomplete [role="option"]';

export interface InboxNoteInEditor {
  readonly app: DesktopApp;
  readonly mainWindow: MainWindowPage;
  readonly notesFolder: string;
}

/** Starts the app on a notes workspace with `Inbox` open for editing, after its index has been built. */
export async function openInboxNoteForEditing(workspace: TestWorkspace): Promise<InboxNoteInEditor> {
  const notesFolder = join(workspace.homeDocumentsFolder, 'MDX Notes');
  mkdirSync(join(notesFolder, 'Projects'), { recursive: true });
  writeFileSync(join(notesFolder, 'Inbox.md'), '# Inbox\n\nRead ');
  writeFileSync(join(notesFolder, 'Projects', 'Plan.md'), '# Plan\n\n## Goals\n\nShip it.\n');
  writeFileSync(join(notesFolder, 'Projects', 'Planning.md'), '# Planning\n');
  const app = await DesktopApp.launch({ workspace });
  const mainWindow = new MainWindowPage(app.browser);
  await mainWindow.emptyStateText();
  await turnOnNotes(app, mainWindow);
  await createNotesWorkspace(app, mainWindow, 'Journal');
  await (await mainWindow.treeItem('notes.tree.title', 'Inbox')).click();
  await mainWindow.waitForDocumentHeading('Inbox');
  await waitUntilIndexed(app, mainWindow);
  await mainWindow.startEditing();
  return { app, mainWindow, notesFolder };
}

export async function suggestionLabels(app: DesktopApp): Promise<string[]> {
  return app.browser.$$(`${SUGGESTIONS} .cm-completionLabel`).map((label) => label.getText());
}

async function turnOnNotes(app: DesktopApp, mainWindow: MainWindowPage): Promise<void> {
  const controlWheel = new ControlWheelPage(app.browser, mainWindow);
  await controlWheel.openControlWheel();
  await controlWheel.openKindSettings();
  await controlWheel.setKindEnabled('Notes', true);
  await controlWheel.pressInWheel('Escape');
  await controlWheel.pressInWheel('Escape');
  await app.browser.waitUntil(async () => !(await controlWheel.isOpen()));
}

async function createNotesWorkspace(
  app: DesktopApp,
  mainWindow: MainWindowPage,
  name: string,
): Promise<void> {
  await mainWindow.searchInCommandPalette('>New Workspace…');
  await mainWindow.waitForCommandPaletteOption('New Workspace…');
  await mainWindow.pressShortcut('Enter');
  const dialog = app.browser.$('[role="dialog"]');
  await dialog.$('input#workspace-name').setValue(name);
  await mainWindow.chooseOption('[role="dialog"] select#workspace-kind', 'notes');
  await dialog.$('[role="group"][aria-labelledby="notes-location-label"] code').waitForDisplayed();
  await mainWindow.confirmNotesFolder({ holdsFiles: true });
  await dialog.$('button=Create').click();
  await app.browser.waitUntil(async () => (await mainWindow.windowTitle()) === `${name} - MDX`);
}

/** The index builds in the background; a search finding the notes says it is done. */
async function waitUntilIndexed(app: DesktopApp, mainWindow: MainWindowPage): Promise<void> {
  await mainWindow.pressShortcut('Ctrl+Shift+F');
  await app.browser.waitUntil(
    async () => {
      const found = await mainWindow.searchedDocumentNames('ship');
      return found.includes('Plan.md');
    },
    { timeout: INDEX_WAIT_MS },
  );
}
