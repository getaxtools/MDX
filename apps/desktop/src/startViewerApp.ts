import { ViewerSession, isProtectedLocation, workspaceKindsFor } from '@mdx/core';
import { DEFAULT_LOCALE, type Translator } from '@mdx/i18n';
import { createCodeHighlighter, createMarkdownRenderer, createRichBlockRenderer } from '@mdx/renderer';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ViewerApp, ViewerController, translatedAlertTitles, type AppInfo } from '@mdx/ui';
import type { DisplayLanguage, StartupProgress } from '@mdx/ui/startup';
import { mount } from 'svelte';
import { TauriAppMenu } from './ports/TauriAppMenu';
import { TauriAppWindows } from './ports/TauriAppWindows';
import { TauriAttachments } from './ports/TauriAttachments';
import type { TauriAppState } from './ports/TauriAppState';
import { TauriDocumentFiles } from './ports/TauriDocumentFiles';
import { TauriDocumentLinks } from './ports/TauriDocumentLinks';
import { TauriDocumentRequests } from './ports/TauriDocumentRequests';
import { TauriDocumentResources } from './ports/TauriDocumentResources';
import { TauriDesktopShell } from './ports/TauriDesktopShell';
import { TauriDocumentExport } from './ports/TauriDocumentExport';
import { TauriDocumentWatcher } from './ports/TauriDocumentWatcher';
import { TauriFavouritesFile } from './ports/TauriFavouritesFile';
import { TauriJumpList } from './ports/TauriJumpList';
import { TauriFolderWatcher } from './ports/TauriFolderWatcher';
import { TauriFolders } from './ports/TauriFolders';
import { TauriNoteFiles } from './ports/TauriNoteFiles';
import { TauriNoteTransfer } from './ports/TauriNoteTransfer';
import { TauriSpecProjects } from './ports/TauriSpecProjects';
import { TauriNotesIndex } from './ports/TauriNotesIndex';
import { TauriNotesLocations } from './ports/TauriNotesLocations';
import { TauriNotesMoves } from './ports/TauriNotesMoves';
import { TauriProtectedNotes } from './ports/TauriProtectedNotes';
import { TauriRemoteDocuments } from './ports/TauriRemoteDocuments';
import { TauriWorkspaceFiles } from './ports/TauriWorkspaceFiles';
import { TauriWorkspaceStore } from './ports/TauriWorkspaceStore';
import { WebViewPrinter } from './ports/WebViewPrinter';
import { tauriCommands } from './ports/tauriCommands';
import { followIdleLockTime } from './followIdleLockTime';
import { followViewSetting } from './followViewSetting';
import { loadThirdPartyLicenses } from './loadThirdPartyLicenses';
import { reportInputForIdleLock } from './reportInputForIdleLock';

export interface ViewerAppStart {
  readonly appState: TauriAppState;
  readonly displayLanguage: DisplayLanguage;
  readonly startupScreen: StartupProgress;
}

/** Loaded after the start-up screen shows, so the screen never waits for the app's code. */
export async function startViewerApp({
  appState,
  displayLanguage,
  startupScreen,
}: ViewerAppStart): Promise<void> {
  const appElement = document.getElementById('app');
  if (!appElement) throw new Error('The #app element is missing from index.html');

  const { locale, messages, translator } = displayLanguage;
  const menu = new TauriAppMenu();
  if (locale !== DEFAULT_LOCALE) await menu.showLabels(messages);
  const appInfo = await tauriCommands.getAppInfo();
  const appWindows = new TauriAppWindows();
  const session = createViewerSession(appState, appInfo, appWindows.windowId);
  const cacheLimitListeners = new Set<() => void>();
  const controller = createViewerController({ session, appWindows, menu, translator, cacheLimitListeners });
  mount(ViewerApp, {
    target: appElement,
    props: {
      controller,
      translator,
      platform: 'windows',
      appInfo,
      codeHighlighter: createCodeHighlighter(),
      richBlocks: createRichBlockRenderer({ window }),
      loadThirdPartyLicenses,
    },
  });
  saveOrAskBeforeClosing(controller);
  reportInputForIdleLock(window, () => void tauriCommands.noteProtectedInput().catch(() => undefined));

  startupScreen.showStage('restoringDocuments');
  try {
    await controller.start(() => followCacheLimit(session, cacheLimitListeners));
    followIdleLockTime(session, tauriCommands.setProtectedIdleLockTime);
  } finally {
    startupScreen.finish();
  }
}

function followCacheLimit(session: ViewerSession, cacheLimitListeners: ReadonlySet<() => void>): void {
  followViewSetting(session, {
    read: (settings) => settings.webDocumentCacheLimitMegabytes,
    send: tauriCommands.setRemoteCacheLimit,
    onSent: () => cacheLimitListeners.forEach((listener) => listener()),
  });
}

interface ViewerControllerSources {
  readonly session: ViewerSession;
  readonly appWindows: TauriAppWindows;
  readonly menu: TauriAppMenu;
  readonly translator: Translator;
  /** Told each time the app has applied a new cache limit for web documents. */
  readonly cacheLimitListeners: Set<() => void>;
}

function createViewerController({
  session,
  appWindows,
  menu,
  translator,
  cacheLimitListeners,
}: ViewerControllerSources): ViewerController {
  return new ViewerController({
    session,
    appWindows,
    requests: new TauriDocumentRequests(),
    renderer: createMarkdownRenderer({ window, alertTitles: translatedAlertTitles(translator) }),
    translator,
    menu,
    jumpList: new TauriJumpList(),
    watcher: new TauriDocumentWatcher(),
    resources: new TauriDocumentResources(),
    printer: new WebViewPrinter(),
    links: new TauriDocumentLinks(),
    folders: new TauriFolders(),
    folderWatcher: new TauriFolderWatcher(),
    favouritesFile: new TauriFavouritesFile(),
    desktopShell: new TauriDesktopShell(),
    documentExport: new TauriDocumentExport(),
    attachments: new TauriAttachments(),
    workspaceFiles: new TauriWorkspaceFiles(),
    notesLocations: new TauriNotesLocations(),
    notesMoves: new TauriNotesMoves(),
    noteFiles: new TauriNoteFiles(),
    noteTransfer: new TauriNoteTransfer(),
    specProjects: new TauriSpecProjects(),
    notesIndex: new TauriNotesIndex(),
    protectedNotes: new TauriProtectedNotes(),
    protectedDocuments: { isProtected: isProtectedLocation },
    onWebDocumentCacheLimitApplied: (listener) => {
      cacheLimitListeners.add(listener);
      return () => cacheLimitListeners.delete(listener);
    },
  });
}

function createViewerSession(appState: TauriAppState, appInfo: AppInfo, windowId: string): ViewerSession {
  return new ViewerSession({
    documentFiles: new TauriDocumentFiles(),
    appState,
    now: () => Date.now(),
    kindRegistry: workspaceKindsFor({
      allowsPlannedKindPreview: appInfo.allowsPlannedKindPreview ?? false,
    }),
    appVersion: appInfo.version,
    workspaceStore: new TauriWorkspaceStore(),
    windowId,
    remoteDocuments: new TauriRemoteDocuments(),
  });
}

function saveOrAskBeforeClosing(controller: ViewerController): void {
  const appWindow = getCurrentWindow();
  void appWindow.onCloseRequested(async (event) => {
    if (controller.isCopyingNotes()) {
      event.preventDefault();
      if (!(await controller.confirmClosingDuringNotesMove())) return;
      if (!(await controller.confirmClosingWindow())) return;
      await controller.saveNow();
      await controller.settleTurnedOffKinds();
      await appWindow.destroy();
      return;
    }
    if (!controller.hasUnsavedDocuments()) {
      await controller.saveNow();
      await controller.settleTurnedOffKinds();
      return;
    }
    event.preventDefault();
    if (!(await controller.confirmClosingWindow())) {
      // Exit may have asked every window to close; this one stays, so later closes count again.
      await tauriCommands.closeCancelled();
      return;
    }
    await controller.saveNow();
    await controller.settleTurnedOffKinds();
    await appWindow.destroy();
  });
}
