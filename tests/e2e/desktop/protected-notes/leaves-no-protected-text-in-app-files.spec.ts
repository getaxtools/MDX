import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { ProtectedNotesPage } from '../../pages/ProtectedNotesPage';
import { webviewProcessCount } from '../../support/appNetworkConnections';
import { DesktopApp } from '../../support/DesktopApp';
import { scanFilesForWords } from '../../support/scanFilesForWords';
import { TestWorkspace } from '../../support/TestWorkspace';
import { waitForWebViewToRelease } from '../../support/waitForWebViewToRelease';

const PASSWORD = 'correct horse battery';
const PROTECTED_TITLE = 'quokkaledger';
const PROTECTED_WORD = 'zephyrmarmalade';
const UNSAVED_PROTECTED_WORD = 'bilbycustard';
const PLAIN_WORD = 'wombatcabbage';
/** Written to the webview's own storage, which the app never uses, so finding it proves the scan reads the webview profile. */
const WEBVIEW_STORAGE_WORD = 'numbatparsnip';
const ENCRYPTED_NOTES_FOLDER = join('.mdx-notes', 'protected', 'notes');
const LOCKED_FILE_WAIT_MS = 15_000;
const WEBVIEW_RELEASE_TIMEOUT_MS = 15_000;

describe('leaving no protected text in the files the app writes', () => {
  let workspace: TestWorkspace;
  let webviewFolder: string;
  let app: DesktopApp | undefined;
  let browser: WebdriverIO.Browser;
  let mainWindow: MainWindowPage;
  let protectedNotes: ProtectedNotesPage;

  async function writeAndSave(text: string, tabName: string): Promise<void> {
    await mainWindow.typeAtEndOfDocument(text);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(tabName);
  }

  async function createPlainNote(name: string): Promise<void> {
    await browser.$('button[aria-label="New Note"]').click();
    const input = browser.$('input[aria-label="Name of the new note"]');
    await input.setValue(name);
    await mainWindow.pressKeyOn(input, 'Enter');
    await mainWindow.waitForActiveTab(`${name}.md`);
  }

  function readEncryptedNotes(): Map<string, Buffer> {
    const notes = readdirSync(workspace.rootFolder, { recursive: true, withFileTypes: true }).filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.mdxp') &&
        entry.parentPath.endsWith(`${sep}${ENCRYPTED_NOTES_FOLDER}`),
    );
    return new Map(
      notes.map((entry) => [
        join(entry.parentPath, entry.name),
        readFileSync(join(entry.parentPath, entry.name)),
      ]),
    );
  }

  function hasAnyNoteChanged(before: Map<string, Buffer>, after: Map<string, Buffer>): boolean {
    return [...after].some(([path, bytes]) => !before.get(path)?.equals(bytes));
  }

  function appFolders(): string[] {
    return [workspace.rootFolder, webviewFolder];
  }

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    webviewFolder = join(tmpdir(), 'mdx-ui-test-webview', `${String(process.pid)}-word-scan`);
    rmSync(webviewFolder, { recursive: true, force: true });
    // The app starts only when its profile folder lies inside its temporary folder.
    const appTempFolder = workspace.rootFolder;
    app = await DesktopApp.launch({
      workspace,
      environment: { WEBVIEW2_USER_DATA_FOLDER: webviewFolder, TMP: appTempFolder, TEMP: appTempFolder },
    });
    browser = app.browser;
    mainWindow = new MainWindowPage(browser);
    protectedNotes = new ProtectedNotesPage(browser, mainWindow);
    await mainWindow.emptyStateText();
    await protectedNotes.createNotesWorkspace('Journal');
    await protectedNotes.setUp(PASSWORD);
  });

  afterEach(async () => {
    await app?.quit();
    workspace.remove();
    rmSync(webviewFolder, { recursive: true, force: true });
  });

  async function writePlainAndProtectedNotes(): Promise<void> {
    await createPlainNote('Shopping');
    await writeAndSave(PLAIN_WORD, 'Shopping.md');
    await protectedNotes.createNote(PROTECTED_TITLE);
    await writeAndSave(PROTECTED_WORD, PROTECTED_TITLE);
  }

  async function quitWithoutAsking(): Promise<boolean | undefined> {
    return app?.quit();
  }

  async function expectQuittingLeavesNoProtectedText(quitApp = quitWithoutAsking): Promise<void> {
    await browser.execute((word) => {
      localStorage.setItem('word-scan-control', word);
    }, WEBVIEW_STORAGE_WORD);
    const wasProfileHeldWhileRunning = existsSync(join(webviewFolder, 'EBWebView', 'lockfile'));
    const hasFoundWebViewProcessesWhileRunning = webviewProcessCount(webviewFolder) > 0;
    const hasExitedByItself = await quitApp();
    app = undefined;
    await waitForWebViewToRelease(webviewFolder, WEBVIEW_RELEASE_TIMEOUT_MS);

    const protectedScan = await scanFilesForWords(
      appFolders(),
      [PROTECTED_TITLE, PROTECTED_WORD, UNSAVED_PROTECTED_WORD],
      LOCKED_FILE_WAIT_MS,
    );
    const plainScan = await scanFilesForWords(appFolders(), [PLAIN_WORD], LOCKED_FILE_WAIT_MS);
    const webviewStorageScan = await scanFilesForWords(
      [webviewFolder],
      [WEBVIEW_STORAGE_WORD],
      LOCKED_FILE_WAIT_MS,
    );

    expect(wasProfileHeldWhileRunning).toBe(true);
    expect(hasFoundWebViewProcessesWhileRunning).toBe(true);
    expect(hasExitedByItself).toBe(true);
    expect(protectedScan).toEqual({ filesHoldingWords: [], unreadableFiles: [] });
    expect(plainScan.filesHoldingWords.some((file) => file.endsWith('Shopping.md'))).toBe(true);
    expect(webviewStorageScan.filesHoldingWords).not.toEqual([]);
  }

  it('no file in the folders the app writes to holds a protected title or word', async () => {
    await writePlainAndProtectedNotes();
    await protectedNotes.lockFromHeader();

    await expectQuittingLeavesNoProtectedText();
  });

  it('no file holds a protected title or word after quitting with the note unlocked and open', async () => {
    await writePlainAndProtectedNotes();
    await mainWindow.waitForActiveTab(PROTECTED_TITLE);

    await expectQuittingLeavesNoProtectedText();
  });

  it('no file holds a protected title or word after saving an unlocked note on the way out', async () => {
    await writePlainAndProtectedNotes();
    await mainWindow.typeAtEndOfDocument(UNSAVED_PROTECTED_WORD);
    await mainWindow.waitForUnsavedTab(PROTECTED_TITLE);
    const notesBeforeQuit = readEncryptedNotes();

    await expectQuittingLeavesNoProtectedText(async () => {
      const quitting = app?.quit();
      await mainWindow.answerUnsavedChanges('saving.unsavedDialog.save');
      return quitting;
    });

    expect(notesBeforeQuit.size).toBeGreaterThan(0);
    expect(hasAnyNoteChanged(notesBeforeQuit, readEncryptedNotes())).toBe(true);
  });
});
