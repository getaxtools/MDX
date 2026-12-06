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
  InMemoryNotesIndex,
  InMemoryNotesLocations,
  InMemoryNotesMoves,
  InMemoryNoteTransfer,
  InMemoryProtectedNotes,
  InMemorySpecProjects,
  InMemoryWorkspaceFiles,
  InMemoryWorkspaceStore,
} from '@mdx/platform';
import { createCodeHighlighter, createMarkdownRenderer, createRichBlockRenderer } from '@mdx/renderer';
import { translatedAlertTitles, ViewerApp, ViewerController, type AppInfo } from '@mdx/ui';
import { prepareDisplayLanguage } from '@mdx/ui/startup';
import { mount } from 'svelte';
import type { HarnessSeed } from './HarnessSeed';
import { NoteFilesOnDocuments } from './NoteFilesOnDocuments';

const APP_INFO: AppInfo = { version: '0.0.0', dataFolder: 'C:\\MdxTest\\profile' };

/** The fakes a test reads, or that another fake stands on. */
interface SharedFakes {
  readonly documentFiles: InMemoryDocumentFiles;
  readonly appState: InMemoryAppState;
  readonly desktopShell: InMemoryDesktopShell;
  readonly documentWatcher: InMemoryDocumentWatcher;
}

function createSharedFakes(seed: HarnessSeed): SharedFakes {
  return {
    documentFiles: new InMemoryDocumentFiles(seed.textByPath),
    appState: new InMemoryAppState(seed.savedState),
    desktopShell: new InMemoryDesktopShell(),
    documentWatcher: new InMemoryDocumentWatcher(),
  };
}

function createSession({ documentFiles, appState }: SharedFakes): ViewerSession {
  return new ViewerSession({
    documentFiles,
    appState,
    now: () => Date.now(),
    // As the desktop UI test build does, so planned kinds can be turned on.
    kindRegistry: workspaceKindsFor({ allowsPlannedKindPreview: true }),
    appVersion: APP_INFO.version,
    workspaceStore: new InMemoryWorkspaceStore(),
    windowId: 'main',
  });
}

function foldersOf({ documentsByFolder = {} }: HarnessSeed): InMemoryFolders {
  const contents: Record<string, InMemoryFolderContents> = {};
  for (const [path, documents] of Object.entries(documentsByFolder)) contents[path] = { documents };
  return new InMemoryFolders(contents);
}

function createController(seed: HarnessSeed, fakes: SharedFakes, translator: Translator): ViewerController {
  return new ViewerController({
    session: createSession(fakes),
    translator,
    requests: new InMemoryDocumentRequests([...seed.startupPaths]),
    renderer: createMarkdownRenderer({ window, alertTitles: translatedAlertTitles(translator) }),
    appWindows: new InMemoryAppWindows('main'),
    menu: new InMemoryAppMenu(),
    jumpList: new InMemoryJumpList(),
    watcher: fakes.documentWatcher,
    links: new InMemoryDocumentLinks(),
    folders: foldersOf(seed),
    folderWatcher: new InMemoryFolderWatcher(),
    favouritesFile: new InMemoryFavouritesFile(),
    desktopShell: fakes.desktopShell,
    documentExport: new InMemoryDocumentExport(),
    attachments: new InMemoryAttachments(),
    workspaceFiles: new InMemoryWorkspaceFiles(),
    notesLocations: new InMemoryNotesLocations(),
    notesMoves: new InMemoryNotesMoves(),
    noteFiles: new NoteFilesOnDocuments(fakes.documentFiles),
    noteTransfer: new InMemoryNoteTransfer(),
    notesIndex: new InMemoryNotesIndex(),
    specProjects: new InMemorySpecProjects(),
    protectedNotes: new InMemoryProtectedNotes(),
    protectedDocuments: { isProtected: isProtectedLocation },
  });
}

/** The desktop app's interface on in-memory back ends, for tests that need only a browser. */
export async function startHarnessApp(seed: HarnessSeed): Promise<void> {
  const target = document.getElementById('app');
  if (!target) throw new Error('The #app element is missing from the harness page');
  const fakes = createSharedFakes(seed);
  const { translator } = await prepareDisplayLanguage({
    savedState: seed.savedState,
    systemLocales: navigator.languages,
    root: document.documentElement,
  });
  const controller = createController(seed, fakes, translator);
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
  document.documentElement.dataset.harnessStarted = 'true';
}
