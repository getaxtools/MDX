import { ViewerSession, isProtectedLocation, workspaceKindsFor } from '@mdx/core';
import type { Translator } from '@mdx/i18n';
import {
  InMemoryAppMenu,
  InMemoryAppState,
  InMemoryAppWindows,
  InMemoryAttachments,
  InMemoryDesktopShell,
  InMemoryDocumentExport,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
  InMemoryDocumentWatcher,
  InMemoryFavouritesFile,
  InMemoryFolders,
  type InMemoryFolderContents,
  InMemoryFolderWatcher,
  InMemoryJumpList,
  InMemoryNotesLocations,
  InMemoryNotesMoves,
  InMemorySpecProjects,
  InMemoryWorkspaceFiles,
  InMemoryWorkspaceStore,
} from '@mdx/platform';
import { createCodeHighlighter, createMarkdownRenderer, createRichBlockRenderer } from '@mdx/renderer';
import { translatedAlertTitles, ViewerApp, ViewerController, type AppInfo } from '@mdx/ui';
import { prepareDisplayLanguage } from '@mdx/ui/startup';
import { mount } from 'svelte';
import { followIdleLockTime } from '../../../../apps/desktop/src/followIdleLockTime';
import { reportInputForIdleLock } from '../../../../apps/desktop/src/reportInputForIdleLock';
import { CountedNoteTransfer } from './CountedNoteTransfer';
import { DEFAULT_NOTES_FOLDER, type HarnessSeed, type SeededNotesLocations } from './HarnessSeed';
import { IdleLockWatch } from './IdleLockWatch';
import { FoldersOverDocuments } from './FoldersOverDocuments';
import { NoteFilesOnDocuments } from './NoteFilesOnDocuments';
import { NotesIndexOverNoteFiles } from './NotesIndexOverNoteFiles';
import { ProtectedNotesWithUnlockEvents } from './ProtectedNotesWithUnlockEvents';
import { specProjectFilePath } from './specProjectFilePath';
import { seedProtectedSections } from './seedProtectedSections';
import { fillWorkspaceStore, snapshotOfWorkspaceStore } from './WorkspaceStoreSnapshot';

const APP_INFO: AppInfo = { version: '0.0.0', dataFolder: 'C:\\MdxTest\\profile' };

/** The fakes a test reads, or that another fake stands on. */
interface SharedFakes {
  readonly documentFiles: InMemoryDocumentFiles;
  readonly noteFiles: NoteFilesOnDocuments;
  readonly notesIndex: NotesIndexOverNoteFiles;
  readonly notesLocations: InMemoryNotesLocations;
  readonly notesMoves: InMemoryNotesMoves;
  readonly noteTransfer: CountedNoteTransfer;
  readonly appState: InMemoryAppState;
  readonly desktopShell: InMemoryDesktopShell;
  readonly documentWatcher: InMemoryDocumentWatcher;
  readonly workspaceStore: InMemoryWorkspaceStore;
  readonly folders: InMemoryFolders;
  readonly folderWatcher: InMemoryFolderWatcher;
  readonly requests: InMemoryDocumentRequests;
  readonly appWindows: InMemoryAppWindows;
  readonly protectedNotes: ProtectedNotesWithUnlockEvents;
  readonly workspaceFiles: InMemoryWorkspaceFiles;
  readonly specProjects: InMemorySpecProjects;
}

async function createSharedFakes(seed: HarnessSeed): Promise<SharedFakes> {
  const workspaceStore = new InMemoryWorkspaceStore();
  if (seed.workspaceStore) await fillWorkspaceStore(workspaceStore, seed.workspaceStore);
  const documentFiles = new InMemoryDocumentFiles(seed.textByPath);
  for (const folderPath of Object.keys(seed.documentsByFolder ?? {})) documentFiles.addFolder(folderPath);
  for (const [root, { files }] of Object.entries(seed.specProjects ?? {}))
    for (const [relativePath, text] of Object.entries(files))
      documentFiles.write(specProjectFilePath(root, relativePath), text);
  const workspaceFiles = new InMemoryWorkspaceFiles();
  workspaceFiles.startupFile = seed.startupWorkspaceFile;
  const protectedNotes = new ProtectedNotesWithUnlockEvents();
  await seedProtectedSections(protectedNotes, seed.protectedSections ?? []);
  const noteFiles = new NoteFilesOnDocuments(documentFiles, seed.noteFiles, DEFAULT_NOTES_FOLDER);
  return {
    documentFiles,
    noteFiles,
    notesIndex: new NotesIndexOverNoteFiles(noteFiles),
    notesLocations: notesLocationsOf(seed),
    notesMoves: notesMovesOf(seed),
    noteTransfer: noteTransferOf(seed),
    appState: new InMemoryAppState(seed.savedState),
    desktopShell: new InMemoryDesktopShell(),
    documentWatcher: new InMemoryDocumentWatcher(),
    workspaceStore,
    folders: foldersOf(seed, documentFiles),
    folderWatcher: new InMemoryFolderWatcher(),
    requests: new InMemoryDocumentRequests([...seed.startupPaths]),
    appWindows: new InMemoryAppWindows('main'),
    protectedNotes,
    workspaceFiles,
    specProjects: new InMemorySpecProjects(seed.specProjects),
  };
}

function notesLocationsOf({ noteFiles = {}, notesLocations: seeded }: HarnessSeed): InMemoryNotesLocations {
  const notesLocations = new InMemoryNotesLocations();
  if (Object.keys(noteFiles).length > 0)
    notesLocations.inspections.set(DEFAULT_NOTES_FOLDER.toLowerCase(), 'existingFiles');
  if (!seeded) return notesLocations;
  for (const [path, id] of Object.entries(seeded.existingLocationIds))
    notesLocations.existingLocationIds.set(path, id);
  for (const path of seeded.missingPaths) notesLocations.missingPaths.add(path);
  if (seeded.knownFolders) notesLocations.folders = seeded.knownFolders;
  return notesLocations;
}

function seededLocationsOf(notesLocations: InMemoryNotesLocations): SeededNotesLocations {
  return {
    existingLocationIds: Object.fromEntries(notesLocations.existingLocationIds),
    missingPaths: [...notesLocations.missingPaths],
    knownFolders: notesLocations.folders,
  };
}

function noteTransferOf({ pickedImportFolder }: HarnessSeed): CountedNoteTransfer {
  const noteTransfer = new CountedNoteTransfer();
  noteTransfer.pickedImportFolder = pickedImportFolder;
  return noteTransfer;
}

function notesMovesOf({ holdsNotesMoves = false }: HarnessSeed): InMemoryNotesMoves {
  const notesMoves = new InMemoryNotesMoves();
  notesMoves.isHoldingRuns = holdsNotesMoves;
  return notesMoves;
}

function createSession({ documentFiles, appState, workspaceStore }: SharedFakes): ViewerSession {
  return new ViewerSession({
    documentFiles,
    appState,
    now: () => Date.now(),
    // As the desktop UI test build does, so planned kinds can be turned on.
    kindRegistry: workspaceKindsFor({ allowsPlannedKindPreview: true }),
    appVersion: APP_INFO.version,
    workspaceStore,
    windowId: 'main',
  });
}

function foldersOf(
  { documentsByFolder = {}, pickedFolder }: HarnessSeed,
  documentFiles: InMemoryDocumentFiles,
) {
  const contents: Record<string, InMemoryFolderContents> = {};
  for (const [path, documents] of Object.entries(documentsByFolder)) contents[path] = { documents };
  const folders = new FoldersOverDocuments(contents, documentFiles);
  folders.pickedFolder = pickedFolder;
  return folders;
}

function createController(
  fakes: SharedFakes,
  session: ViewerSession,
  translator: Translator,
): ViewerController {
  return new ViewerController({
    session,
    translator,
    requests: fakes.requests,
    renderer: createMarkdownRenderer({ window, alertTitles: translatedAlertTitles(translator) }),
    appWindows: fakes.appWindows,
    menu: new InMemoryAppMenu(),
    jumpList: new InMemoryJumpList(),
    watcher: fakes.documentWatcher,
    links: new InMemoryDocumentLinks(),
    folders: fakes.folders,
    folderWatcher: fakes.folderWatcher,
    favouritesFile: new InMemoryFavouritesFile(),
    desktopShell: fakes.desktopShell,
    documentExport: new InMemoryDocumentExport(),
    attachments: new InMemoryAttachments(),
    workspaceFiles: fakes.workspaceFiles,
    notesLocations: fakes.notesLocations,
    notesMoves: fakes.notesMoves,
    noteFiles: fakes.noteFiles,
    noteTransfer: fakes.noteTransfer,
    notesIndex: fakes.notesIndex,
    specProjects: fakes.specProjects,
    protectedNotes: fakes.protectedNotes,
    protectedDocuments: { isProtected: isProtectedLocation },
  });
}

function notesOf(noteFiles: NoteFilesOnDocuments): Record<string, string> {
  return Object.fromEntries(noteFiles.notePaths().map((path) => [path, noteFiles.textOf(path) ?? '']));
}

function documentsByFolderOf(folders: InMemoryFolders): Record<string, readonly string[]> {
  return Object.fromEntries(
    Object.entries(folders.contentsOfFolders()).map(([path, { documents = [] }]) => [path, documents]),
  );
}

/** The desktop app's interface on in-memory back ends, for tests that need only a browser. */
export async function startHarnessApp(seed: HarnessSeed): Promise<void> {
  const target = document.getElementById('app');
  if (!target) throw new Error('The #app element is missing from the harness page');
  const fakes = await createSharedFakes(seed);
  const { translator } = await prepareDisplayLanguage({
    savedState: seed.savedState,
    systemLocales: navigator.languages,
    root: document.documentElement,
  });
  const session = createSession(fakes);
  const controller = createController(fakes, session, translator);
  const idleLock = new IdleLockWatch(fakes.protectedNotes);
  reportInputForIdleLock(window, () => {
    idleLock.noteInput();
  });
  window.mdxHarness = {
    windowTitle: () => fakes.desktopShell.windowTitle,
    savedState: () => fakes.appState.load(),
    documentText: (path) => fakes.documentFiles.textOf(path),
    writeDocument: (path, text) => {
      fakes.documentFiles.write(path, text);
    },
    reportChange: (path) => {
      fakes.documentWatcher.reportChanges([path]);
    },
    deleteDocument: (path) => {
      fakes.documentFiles.delete(path);
    },
    setFolderDocuments: (folderPath, documentPaths) => {
      fakes.folders.setContents(folderPath, { documents: documentPaths });
    },
    reportFolderChange: (folderPath) => {
      fakes.folderWatcher.reportChanges([folderPath]);
    },
    clipboard: () => ({
      text: fakes.desktopShell.clipboardText,
      html: fakes.desktopShell.clipboardHtml,
    }),
    setClipboard: ({ text, html }) => {
      if (text !== undefined) fakes.desktopShell.clipboardText = text;
      if (html !== undefined) fakes.desktopShell.clipboardHtml = html;
    },
    openWorkspaceFile: (file) => {
      fakes.workspaceFiles.openFromWindows(file);
    },
    notesImportPickCount: () => fakes.noteTransfer.importPickCount,
    notesImportSources: () => fakes.noteTransfer.imports.map(({ source }) => source),
    finishNotesMove: () => {
      fakes.notesMoves.finishRun();
    },
    notesMoveCalls: () => [...fakes.notesMoves.calls],
    bringNotesFolderBack: () => {
      fakes.notesLocations.missingPaths.delete(DEFAULT_NOTES_FOLDER.toLowerCase());
    },
    notePaths: () => fakes.noteFiles.notePaths(),
    writeNote: (path, text) => {
      if (fakes.noteFiles.textOf(path) === undefined) throw new Error(`There is no note at ${path}`);
      fakes.documentFiles.write(path, text);
    },
    reportNoteChange: (path) => {
      fakes.notesIndex.reportChange(path);
    },
    writeSpecProjectFile: (root, relativePath, text) => {
      fakes.specProjects.writeFile(root, relativePath, text);
      fakes.documentFiles.write(specProjectFilePath(root, relativePath), text);
    },
    reportSpecProjectChange: (root) => {
      fakes.specProjects.reportChanges([root]);
    },
    requestDocuments: (paths) => {
      fakes.requests.requestDocuments(paths);
    },
    askToShowWorkspace: async (workspaceName, documentPaths) => {
      const workspace = (await fakes.workspaceStore.loadRegistry()).find(
        ({ name }) => name === workspaceName,
      );
      if (!workspace) return false;
      fakes.appWindows.askToShow(workspace.id, documentPaths);
      return true;
    },
    unlockProtectedSection: async (password) => {
      await fakes.protectedNotes.unlock(DEFAULT_NOTES_FOLDER, password, false);
    },
    protectedSectionStatus: async () => {
      const { isSetUp, isUnlocked, canUnlockOnThisPc } =
        await fakes.protectedNotes.status(DEFAULT_NOTES_FOLDER);
      return { isSetUp, isUnlocked, canUnlockOnThisPc };
    },
    seedForRestart: async () => {
      if ((await fakes.protectedNotes.status(DEFAULT_NOTES_FOLDER)).isSetUp)
        throw new Error('A protected section does not survive a restart of the harness');
      if (seed.specProjects) throw new Error('A spec project does not survive a restart of the harness');
      await controller.saveNow();
      return {
        textByPath: fakes.documentFiles.textsByPath(),
        startupPaths: [],
        savedState: await fakes.appState.load(),
        documentsByFolder: documentsByFolderOf(fakes.folders),
        workspaceStore: await snapshotOfWorkspaceStore(fakes.workspaceStore),
        noteFiles: notesOf(fakes.noteFiles),
        notesLocations: seededLocationsOf(fakes.notesLocations),
      };
    },
  };
  mount(ViewerApp, {
    target,
    props: {
      controller,
      translator,
      platform: 'windows',
      appInfo: APP_INFO,
      codeHighlighter: createCodeHighlighter(),
      richBlocks: createRichBlockRenderer({ window }),
    },
  });
  await controller.start();
  followIdleLockTime(session, (minutes) => {
    idleLock.useIdleLockMinutes(minutes);
    return Promise.resolve();
  });
  document.documentElement.dataset.harnessStarted = 'true';
}
