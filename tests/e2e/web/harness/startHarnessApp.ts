import { ViewerSession, isProtectedLocation, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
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
  InMemoryFolderWatcher,
  InMemoryJumpList,
  InMemoryNoteFiles,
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
import { mount } from 'svelte';
import type { HarnessSeed } from './HarnessSeed';

const APP_INFO: AppInfo = { version: '0.0.0', dataFolder: 'C:\\MdxTest\\profile' };

function createSession(seed: HarnessSeed): ViewerSession {
  return new ViewerSession({
    documentFiles: new InMemoryDocumentFiles(seed.textByPath),
    appState: new InMemoryAppState(),
    now: () => Date.now(),
    // As the desktop UI test build does, so planned kinds can be turned on.
    kindRegistry: workspaceKindsFor({ allowsPlannedKindPreview: true }),
    appVersion: APP_INFO.version,
    workspaceStore: new InMemoryWorkspaceStore(),
    windowId: 'main',
  });
}

function createController(seed: HarnessSeed): ViewerController {
  const translator = createTranslator();
  return new ViewerController({
    session: createSession(seed),
    translator,
    requests: new InMemoryDocumentRequests([...seed.startupPaths]),
    renderer: createMarkdownRenderer({ window, alertTitles: translatedAlertTitles(translator) }),
    appWindows: new InMemoryAppWindows('main'),
    menu: new InMemoryAppMenu(),
    jumpList: new InMemoryJumpList(),
    watcher: new InMemoryDocumentWatcher(),
    links: new InMemoryDocumentLinks(),
    folders: new InMemoryFolders(),
    folderWatcher: new InMemoryFolderWatcher(),
    favouritesFile: new InMemoryFavouritesFile(),
    desktopShell: new InMemoryDesktopShell(),
    documentExport: new InMemoryDocumentExport(),
    attachments: new InMemoryAttachments(),
    workspaceFiles: new InMemoryWorkspaceFiles(),
    notesLocations: new InMemoryNotesLocations(),
    notesMoves: new InMemoryNotesMoves(),
    noteFiles: new InMemoryNoteFiles(),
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
  const controller = createController(seed);
  mount(ViewerApp, {
    target,
    props: {
      controller,
      translator: createTranslator(),
      platform: 'windows',
      appInfo: APP_INFO,
      codeHighlighter: createCodeHighlighter(),
      richBlocks: createRichBlockRenderer({ window }),
    },
  });
  await controller.start();
  document.documentElement.dataset.harnessStarted = 'true';
}
