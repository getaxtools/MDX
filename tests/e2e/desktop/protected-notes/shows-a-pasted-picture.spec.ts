import { readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { ProtectedNotesPage } from '../../pages/ProtectedNotesPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { onePixelPng } from '../../support/onePixelPng';
import { scanFilesForBytes } from '../../support/scanFilesForBytes';
import { TestWorkspace } from '../../support/TestWorkspace';
import { waitForWebViewToRelease } from '../../support/waitForWebViewToRelease';

const PASSWORD = 'correct horse battery';
const NOTE_TITLE = 'Bank details';
const SEALED_FILES_FOLDER = join('.mdx-notes', 'protected', 'notes');
const PICTURE_FILE_NAME = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const WEBVIEW_RELEASE_TIMEOUT_MS = 15_000;
const LOCKED_FILE_WAIT_MS = 15_000;
const PICTURE = onePixelPng(0x2a, 0x7f, 0xd4);

describe('a picture pasted into a protected note', () => {
  let workspace: TestWorkspace;
  let webviewFolder: string;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let protectedNotes: ProtectedNotesPage;
  let notesFolder: string;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    notesFolder = join(workspace.homeDocumentsFolder, 'MDX Notes');
    webviewFolder = join(tmpdir(), 'mdx-ui-test-webview', `${String(process.pid)}-pasted-picture`);
    rmSync(webviewFolder, { recursive: true, force: true });
    // The app starts only when its profile folder lies inside its temporary folder.
    const appTempFolder = workspace.rootFolder;
    app = await DesktopApp.launch({
      workspace,
      environment: { WEBVIEW2_USER_DATA_FOLDER: webviewFolder, TMP: appTempFolder, TEMP: appTempFolder },
    });
    mainWindow = new MainWindowPage(app.browser);
    protectedNotes = new ProtectedNotesPage(app.browser, mainWindow);
    await mainWindow.emptyStateText();
    await protectedNotes.createNotesWorkspace('Journal');
    await protectedNotes.setUp(PASSWORD);
    await protectedNotes.createNote(NOTE_TITLE);
    if (await mainWindow.isEditorInRichText()) await mainWindow.switchEditingMode();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
    rmSync(webviewFolder, { recursive: true, force: true });
  });

  function sealedFileCount(): number {
    return readdirSync(join(notesFolder, SEALED_FILES_FOLDER)).filter((name) => name.endsWith('.mdxp'))
      .length;
  }

  function pictureFilesInNotesFolder(): string[] {
    return readdirSync(notesFolder, { recursive: true, encoding: 'utf8' }).filter(
      (path) => PICTURE_FILE_NAME.test(path) || path.split(sep).includes('Attachments'),
    );
  }

  it('pasted image shows in a protected note and no picture file appears outside the section', async () => {
    const sealedFilesBefore = sealedFileCount();

    await mainWindow.pastePictureIntoEditor([...PICTURE]);
    await app.browser.waitUntil(async () => (await mainWindow.editorText()).includes('](Attachments/'), {
      timeoutMsg: 'The pasted picture was never linked in the note',
    });
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(NOTE_TITLE);
    await mainWindow.pressShortcut('Ctrl+E');
    await app.browser.$('[role="textbox"][aria-label^="Source of"]').waitForExist({
      reverse: true,
      timeoutMsg: 'The editor never closed',
    });

    expect(await mainWindow.loadedPictureAddress()).toMatch(/^blob:/);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
    expect(sealedFileCount()).toBe(sealedFilesBefore + 1);
    expect(pictureFilesInNotesFolder()).toEqual([]);

    await app.quit();
    await waitForWebViewToRelease(webviewFolder, WEBVIEW_RELEASE_TIMEOUT_MS);
    const scan = await scanFilesForBytes([workspace.rootFolder, webviewFolder], PICTURE, LOCKED_FILE_WAIT_MS);
    expect(scan.filesHoldingBytes).toEqual([]);
    expect(scan.unreadableFiles).toEqual([]);
    expect(scan.scannedFiles.some((file) => file.startsWith(webviewFolder))).toBe(true);
    expect(scan.scannedFiles.some((file) => file.startsWith(join(notesFolder, SEALED_FILES_FOLDER)))).toBe(
      true,
    );
  });
});
