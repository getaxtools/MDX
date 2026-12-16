import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ControlWheelPage } from '../../pages/ControlWheelPage';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { NotesFolderSnapshot } from '../../support/NotesFolderSnapshot';
import { TestWorkspace } from '../../support/TestWorkspace';

const INDEX_WAIT_MS = 10_000;

describe('turning the Notes kind off', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let controlWheel: ControlWheelPage;
  let notesSnapshot: NotesFolderSnapshot;
  let notesFolder: string;
  let indexFolder: string;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    notesFolder = join(workspace.homeDocumentsFolder, 'MDX Notes');
    indexFolder = join(workspace.profileFolder, 'notes-index');
    mkdirSync(notesFolder, { recursive: true });
    writeFileSync(join(notesFolder, 'Plan.md'), '# Plan\n\nBook the venue.\n');
    notesSnapshot = NotesFolderSnapshot.take(notesFolder);
    app = await DesktopApp.launch({ workspace });
    mainWindow = new MainWindowPage(app.browser);
    controlWheel = new ControlWheelPage(app.browser, mainWindow);
    await mainWindow.emptyStateText();
  });

  afterEach(async () => {
    await app.quit();
    let changedNotes: string[];
    try {
      changedNotes = notesSnapshot.changedNotes();
    } finally {
      workspace.remove();
    }
    expect(changedNotes).toEqual([]);
  });

  async function setNotesEnabled(isEnabled: boolean): Promise<void> {
    await controlWheel.openControlWheel();
    await controlWheel.openKindSettings();
    await controlWheel.setKindEnabled('Notes', isEnabled);
    await controlWheel.pressInWheel('Escape');
    await controlWheel.pressInWheel('Escape');
    await app.browser.waitUntil(async () => !(await controlWheel.isOpen()));
  }

  async function createNotesWorkspace(name: string): Promise<void> {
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

  /**
   * Every index connection runs in WAL mode, so these side files stand for the open connection and
   * with it the indexing thread and the folder watcher that hold it.
   */
  function openIndexFiles(): string[] {
    return existsSync(indexFolder)
      ? readdirSync(indexFolder).filter(
          (name) => name.endsWith('.notes-index-wal') || name.endsWith('.notes-index-shm'),
        )
      : [];
  }

  it('stops the notes work once no workspace of the kind is shown', async () => {
    await setNotesEnabled(true);
    await createNotesWorkspace('Journal');
    await app.browser.waitUntil(() => openIndexFiles().length > 0, { timeout: INDEX_WAIT_MS });

    await setNotesEnabled(false);
    expect(openIndexFiles().length, 'the reader is still looking at their notes').toBeGreaterThan(0);

    await mainWindow.searchInCommandPalette('>Workspace: Default');
    await mainWindow.waitForCommandPaletteOption('Workspace: Default');
    await mainWindow.pressShortcut('Enter');

    await app.browser.waitUntil(() => openIndexFiles().length === 0, { timeout: INDEX_WAIT_MS });
  });
});
