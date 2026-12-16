import {
  FavouritesList,
  MAX_RICH_TEXT_DOCUMENT_BYTES,
  parseFavouritesFile,
  toFavouritesFile,
  ViewerSession,
  WorkspaceKindsState,
  type WorkspaceKind,
} from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  DocumentOpenError,
  InMemoryAppMenu,
  InMemoryAppState,
  InMemoryDesktopShell,
  InMemoryDocumentExport,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
  InMemoryDocumentWatcher,
  InMemoryFavouritesFile,
  InMemoryFolders,
  InMemoryFolderWatcher,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LIVE_PREVIEW_DELAY_MS,
  OUTLINE_REFRESH_DELAY_MS,
  SETTLE_TURNED_OFF_KINDS_WITHIN_MS,
  STATE_SAVE_DELAY_MS,
  ViewerController,
  type ViewerSnapshot,
} from './ViewerController';

const GUIDE = 'C:\\Docs\\Guide.md';
const NOTES = 'C:\\Docs\\Notes.md';

interface CreateViewerOptions {
  startupPaths?: string[];
  appState?: InMemoryAppState;
  menu?: InMemoryAppMenu;
  watcher?: InMemoryDocumentWatcher;
  links?: InMemoryDocumentLinks;
  folders?: InMemoryFolders;
  favouritesFile?: InMemoryFavouritesFile;
  folderWatcher?: InMemoryFolderWatcher;
  loadSpecViewerCode?: () => Promise<never>;
}

function createViewer({
  startupPaths = [] as string[],
  appState = new InMemoryAppState(),
  menu = new InMemoryAppMenu(),
  watcher = new InMemoryDocumentWatcher(),
  links = new InMemoryDocumentLinks(),
  folders = new InMemoryFolders({ 'C:\\Docs': { folders: ['C:\\Docs\\Specs'], documents: [GUIDE, NOTES] } }),
  favouritesFile = new InMemoryFavouritesFile(),
  folderWatcher = new InMemoryFolderWatcher(),
  ...rest
}: CreateViewerOptions = {}) {
  const desktopShell = new InMemoryDesktopShell();
  const documentExport = new InMemoryDocumentExport();
  const documentFiles = new InMemoryDocumentFiles({ [GUIDE]: '# Guide', [NOTES]: '# Notes' });
  const requests = new InMemoryDocumentRequests(startupPaths);
  const session = new ViewerSession({ documentFiles, appState, now: () => Date.now() });
  const controller = new ViewerController({
    session,
    requests,
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    menu,
    watcher,
    links,
    folders,
    favouritesFile,
    folderWatcher,
    desktopShell,
    documentExport,
    ...rest,
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  const snapshot = () => {
    if (!latest) throw new Error('no snapshot published');
    return latest;
  };
  return {
    controller,
    session,
    requests,
    documentFiles,
    appState,
    menu,
    watcher,
    links,
    folders,
    favouritesFile,
    folderWatcher,
    desktopShell,
    documentExport,
    snapshot,
  };
}

const tabNames = (snapshot: ViewerSnapshot) =>
  snapshot.viewer.tabStrip.tabs().map((tab) => tab.location.fileName);
const activeKeyOf = (snapshot: ViewerSnapshot) =>
  snapshot.viewer.tabStrip.activeTab()?.location.canonicalKey ?? '';

describe('ViewerController', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('opens startup documents and renders the active one', async () => {
    const { controller, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });

    await controller.start();

    expect(tabNames(snapshot())).toEqual(['Guide.md', 'Notes.md']);
    expect(snapshot().activeDocument?.fileName).toBe('Notes.md');
    expect(snapshot().activeDocument?.html).toContain('<h1 id="mdx-notes">Notes</h1>');
    expect(snapshot().activeDocument?.outline).toEqual([
      { level: 1, text: 'Notes', id: 'mdx-notes', line: 0 },
    ]);
  });

  it('shows a document longer than 64 KB in sections, joining them only when the whole HTML is asked for', async () => {
    const parts = Array.from(
      { length: 2000 },
      (_, index) => `## Part ${String(index)}\n\nText of part ${String(index)}.`,
    );
    const { controller, documentFiles, snapshot } = createViewer({ startupPaths: [GUIDE] });
    documentFiles.write(GUIDE, parts.join('\n\n'));

    await controller.start();

    const shown = snapshot().activeDocument;
    expect(shown?.sections?.length).toBeGreaterThan(1);
    expect(shown?.html).toBe(shown?.sections?.map((section) => section.html()).join(''));
    expect(shown?.outline).toHaveLength(2000);
  });

  it('shows a document of 64 KB or less whole, as one piece of HTML', async () => {
    const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });

    await controller.start();

    expect(snapshot().activeDocument?.sections).toBeUndefined();
  });

  it('opens documents requested from outside, such as a drop or a second launch', async () => {
    const { controller, requests, snapshot } = createViewer();
    await controller.start();

    requests.requestDocuments([GUIDE]);
    await vi.waitFor(() => expect(tabNames(snapshot())).toEqual(['Guide.md']));
  });

  it('opens the documents picked in the open dialog', async () => {
    const { controller, requests, snapshot } = createViewer();
    requests.pickedPaths = [GUIDE];
    await controller.start();

    await controller.execute({ kind: 'openDocuments' });

    expect(tabNames(snapshot())).toEqual(['Guide.md']);
  });

  it('explains why a document could not be opened', async () => {
    const { controller, documentFiles, snapshot } = createViewer({ startupPaths: [NOTES] });
    documentFiles.makeUnreachable(NOTES);

    await controller.start();

    expect(snapshot().notice).toBe(
      `The location of ${NOTES} can't be reached. Check your network connection and try again.`,
    );
    expect(tabNames(snapshot())).toEqual([]);
  });

  it('dismisses the notice', async () => {
    const { controller, documentFiles, snapshot } = createViewer({ startupPaths: [NOTES] });
    documentFiles.delete(NOTES);
    await controller.start();

    controller.dismissNotice();

    expect(snapshot()).not.toHaveProperty('notice');
  });

  it('tells the user when saved state had to be reset', async () => {
    const { controller, snapshot } = createViewer({ appState: new InMemoryAppState('corrupt') });

    await controller.start();

    expect(snapshot().notice).toBe('Your saved tabs and favourites could not be read, so MDX started fresh.');
  });

  it('names the newer version that saved state this version cannot read', async () => {
    const { controller, snapshot } = createViewer({
      appState: new InMemoryAppState({ schemaVersion: 2, savedByAppVersion: '2.0.0' }),
    });

    await controller.start();

    expect(snapshot().notice).toContain('came from MDX 2.0.0, which is newer than this version');
  });

  it('says a newer version saved the state even when it is not named', async () => {
    const { controller, snapshot } = createViewer({ appState: new InMemoryAppState({ schemaVersion: 2 }) });

    await controller.start();

    expect(snapshot().notice).toContain('came from a newer version of MDX');
  });

  it('saves state shortly after a change, not on every change', async () => {
    const { controller, appState } = createViewer();
    await controller.start();

    await controller.openDocuments([GUIDE, NOTES]);
    await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS - 1);
    const savesBeforeDelay = appState.saveCount;
    await vi.advanceTimersByTimeAsync(1);

    expect(savesBeforeDelay).toBe(0);
    expect(appState.saveCount).toBe(1);
  });

  it('restores tabs and loads the active document after a restart', async () => {
    const first = createViewer({ startupPaths: [GUIDE] });
    await first.controller.start();
    await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);
    first.controller.stop();

    const second = createViewer({ appState: first.appState });
    await second.controller.start();

    expect(tabNames(second.snapshot())).toEqual(['Guide.md']);
    expect(second.snapshot().activeDocument?.html).toContain('Guide');
  });

  it('shows restored favourites and recent files when no tab was left open', async () => {
    const first = createViewer({ startupPaths: [GUIDE] });
    await first.controller.start();
    await first.controller.execute({ kind: 'toggleFavourite' });
    await first.controller.execute({ kind: 'closeActiveTab' });
    await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);
    first.controller.stop();

    const second = createViewer({ appState: first.appState });
    await second.controller.start();

    const restored = second.snapshot().viewer;
    expect(restored.favourites.favourites().map((favourite) => favourite.location.fileName)).toEqual([
      'Guide.md',
    ]);
    expect(restored.recentFiles.entries().map((recentFile) => recentFile.location.fileName)).toEqual([
      'Guide.md',
    ]);
    expect(tabNames(second.snapshot())).toEqual([]);
  });

  it('does not save again just because the saved state was restored', async () => {
    const first = createViewer({ startupPaths: [GUIDE] });
    await first.controller.start();
    await first.controller.execute({ kind: 'closeActiveTab' });
    await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);
    first.controller.stop();
    const savesBeforeRestart = first.appState.saveCount;

    const second = createViewer({ appState: first.appState });
    await second.controller.start();
    await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);

    expect(first.appState.saveCount).toBe(savesBeforeRestart);
  });

  it('reports a restored tab whose file has disappeared', async () => {
    const first = createViewer({ startupPaths: [GUIDE] });
    await first.controller.start();
    await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);

    const second = createViewer({ appState: first.appState });
    second.documentFiles.delete(GUIDE);
    await second.controller.start();

    expect(second.snapshot().notice).toContain('could not be found');
    expect(second.snapshot()).not.toHaveProperty('activeDocument');
  });

  describe('commands', () => {
    async function viewerWithTwoTabs() {
      const viewer = createViewer({ startupPaths: [GUIDE, NOTES] });
      await viewer.controller.start();
      return viewer;
    }

    it('opens the operating system language settings for spelling', async () => {
      const { controller, desktopShell } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'openLanguageSettings' });

      expect(desktopShell.languageSettingsOpenings).toBe(1);
    });

    it('closes the active tab', async () => {
      const { controller, snapshot } = await viewerWithTwoTabs();

      await controller.execute({ kind: 'closeActiveTab' });
      await vi.waitFor(() => expect(snapshot().activeDocument?.fileName).toBe('Guide.md'));

      expect(tabNames(snapshot())).toEqual(['Guide.md']);
    });

    it('reopens the last closed tab', async () => {
      const { controller, snapshot } = await viewerWithTwoTabs();

      await controller.execute({ kind: 'closeActiveTab' });
      await controller.execute({ kind: 'reopenClosedTab' });

      expect(tabNames(snapshot())).toEqual(['Guide.md', 'Notes.md']);
    });

    it('switches tabs forward, backward and by number', async () => {
      const { controller, snapshot } = await viewerWithTwoTabs();
      const activeName = () => snapshot().viewer.tabStrip.activeTab()?.location.fileName;

      await controller.execute({ kind: 'nextTab' });
      expect(activeName()).toBe('Guide.md');
      await controller.execute({ kind: 'previousTab' });
      expect(activeName()).toBe('Notes.md');
      await controller.execute({ kind: 'activateTabNumber', numberKey: 1 });
      expect(activeName()).toBe('Guide.md');
    });

    it('toggles the active document as a favourite', async () => {
      const { controller, snapshot } = await viewerWithTwoTabs();
      const isNotesFavourite = () =>
        snapshot()
          .viewer.favourites.favourites()
          .some((favourite) => favourite.location.fileName === 'Notes.md');

      await controller.execute({ kind: 'toggleFavourite' });
      expect(isNotesFavourite()).toBe(true);
      await controller.execute({ kind: 'toggleFavourite' });
      expect(isNotesFavourite()).toBe(false);
    });

    it('does nothing for tab commands when no document is open', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'closeActiveTab' });
      await controller.execute({ kind: 'toggleFavourite' });

      expect(tabNames(snapshot())).toEqual([]);
      expect(snapshot().viewer.favourites.favourites()).toEqual([]);
    });
  });

  describe('sidebar and tab actions', () => {
    it('opens file favourites and recent files, and ignores folder favourites for now', async () => {
      const { controller, session, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      const guide = snapshot().viewer.tabStrip.tabs()[0];
      if (!guide) throw new Error('expected an open tab');
      controller.closeTab(guide.location.canonicalKey);

      await controller.openFavourite({ location: guide.location, kind: 'folder' });
      expect(tabNames(snapshot())).toEqual([]);
      await controller.openFavourite({ location: guide.location, kind: 'file' });
      expect(tabNames(snapshot())).toEqual(['Guide.md']);

      session.updateTabs((tabStrip) => tabStrip.close(guide.location.canonicalKey));
      const [recentFile] = snapshot().viewer.recentFiles.entries();
      if (!recentFile) throw new Error('expected a recent file');
      await controller.openRecentFile(recentFile);
      expect(tabNames(snapshot())).toEqual(['Guide.md']);
    });

    it('activates a tab chosen in the tab strip', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();
      const [guide] = snapshot().viewer.tabStrip.tabs();
      if (!guide) throw new Error('expected an open tab');

      controller.activateTab(guide.location.canonicalKey);

      await vi.waitFor(() => expect(snapshot().activeDocument?.fileName).toBe('Guide.md'));
    });
  });

  it('saves immediately when asked, for example when the window closes', async () => {
    const { controller, appState } = createViewer({ startupPaths: [GUIDE] });
    await controller.start();

    await controller.saveNow();
    await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);

    expect(appState.saveCount).toBe(1);
  });

  it('stops listening for requests and pending saves when stopped', async () => {
    const { controller, requests, appState } = createViewer({ startupPaths: [GUIDE] });
    await controller.start();

    controller.stop();
    await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);

    expect(requests.listenerCount()).toBe(0);
    expect(appState.saveCount).toBe(0);
  });

  it('shows images next to the document through the resources port', async () => {
    const documentFiles = new InMemoryDocumentFiles({ [GUIDE]: '![Diagram](images/diagram.png)' });
    const controller = new ViewerController({
      session: new ViewerSession({ documentFiles, appState: new InMemoryAppState(), now: () => 0 }),
      requests: new InMemoryDocumentRequests([GUIDE]),
      renderer: createMarkdownRenderer({ window }),
      translator: createTranslator(),
      resources: {
        imageUrl: (documentPath, source) => `image://${encodeURIComponent(documentPath)}/${source}`,
      },
    });
    let html = '';
    controller.subscribe((snapshot) => (html = snapshot.activeDocument?.html ?? ''));

    await controller.start();

    expect(html).toContain(`src="image://${encodeURIComponent(GUIDE)}/images/diagram.png"`);
  });

  it('renders a block of an open document with its pictures resolved as in its preview', async () => {
    const documentFiles = new InMemoryDocumentFiles({ [GUIDE]: '# Guide' });
    const controller = new ViewerController({
      session: new ViewerSession({ documentFiles, appState: new InMemoryAppState(), now: () => 0 }),
      requests: new InMemoryDocumentRequests([GUIDE]),
      renderer: createMarkdownRenderer({ window }),
      translator: createTranslator(),
      resources: {
        imageUrl: (documentPath, source) => `image://${encodeURIComponent(documentPath)}/${source}`,
      },
    });
    await controller.start();

    const html = controller.renderDocumentBlock(GUIDE.toLowerCase(), '![Diagram](images/diagram.png)');
    const unknown = controller.renderDocumentBlock('c:\\elsewhere.md', '![Diagram](images/diagram.png)');

    expect(html).toContain(`src="image://${encodeURIComponent(GUIDE)}/images/diagram.png"`);
    expect(unknown).not.toContain('src=');
  });

  it('prints only when a document is open, once the shown document has drawn', async () => {
    const printer = { printActiveDocument: vi.fn() };
    const empty = new ViewerController({
      session: new ViewerSession({
        documentFiles: new InMemoryDocumentFiles(),
        appState: new InMemoryAppState(),
        now: () => 0,
      }),
      requests: new InMemoryDocumentRequests(),
      renderer: createMarkdownRenderer({ window }),
      translator: createTranslator(),
      printer,
    });
    await empty.start();
    await empty.execute({ kind: 'print' });
    expect(printer.printActiveDocument).not.toHaveBeenCalled();

    const withDocument = new ViewerController({
      session: new ViewerSession({
        documentFiles: new InMemoryDocumentFiles({ [GUIDE]: '# Guide' }),
        appState: new InMemoryAppState(),
        now: () => 0,
      }),
      requests: new InMemoryDocumentRequests([GUIDE]),
      renderer: createMarkdownRenderer({ window }),
      translator: createTranslator(),
      printer,
    });
    let printRequest: number | undefined;
    withDocument.subscribe((snapshot) => (printRequest = snapshot.printRequest));
    await withDocument.start();
    await withDocument.execute({ kind: 'print' });
    const wasPrintedBeforeDrawing = printer.printActiveDocument.mock.calls.length > 0;
    withDocument.printShownDocument();

    expect(printRequest).toBe(1);
    expect(wasPrintedBeforeDrawing).toBe(false);
    expect(printer.printActiveDocument).toHaveBeenCalledOnce();
  });

  it('remembers where each tab was scrolled and restores it after a restart', async () => {
    const first = createViewer({ startupPaths: [GUIDE] });
    await first.controller.start();
    first.controller.rememberScrollPosition(0.4);
    await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);
    first.controller.stop();

    const second = createViewer({ appState: first.appState });
    await second.controller.start();

    expect(second.snapshot().activeDocument?.scrollRatio).toBe(0.4);
  });

  it('passes front matter on so it can be shown as properties', async () => {
    const documentFiles = new InMemoryDocumentFiles({ [GUIDE]: '---\ntitle: Guide\n---\n# Guide' });
    const controller = new ViewerController({
      session: new ViewerSession({ documentFiles, appState: new InMemoryAppState(), now: () => 0 }),
      requests: new InMemoryDocumentRequests([GUIDE]),
      renderer: createMarkdownRenderer({ window }),
      translator: createTranslator(),
    });
    let frontMatter: string | undefined;
    controller.subscribe((snapshot) => (frontMatter = snapshot.activeDocument?.frontMatter));

    await controller.start();

    expect(frontMatter).toBe('title: Guide');
  });

  it('switches between the rendered document and its source', async () => {
    const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
    await controller.start();

    await controller.execute({ kind: 'toggleSourceView' });
    expect(snapshot().isSourceView).toBe(true);
    expect(snapshot().activeDocument?.source).toBe('# Guide');
    await controller.execute({ kind: 'toggleSourceView' });

    expect(snapshot()).not.toHaveProperty('isSourceView');
  });

  describe('folder favourites', () => {
    it('adds a chosen folder to the favourites once', async () => {
      const { controller, folders, snapshot } = createViewer();
      folders.pickedFolder = 'C:\\Docs';
      await controller.start();

      await controller.execute({ kind: 'addFolderFavourite' });
      await controller.execute({ kind: 'addFolderFavourite' });

      const favourites = snapshot().viewer.favourites.favourites();
      expect(favourites.map((favourite) => [favourite.location.fileName, favourite.kind])).toEqual([
        ['Docs', 'folder'],
      ]);
    });

    it('does nothing when the user cancels choosing a folder', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'openFolder' });
      await controller.execute({ kind: 'addFolderFavourite' });

      expect(snapshot().viewer.favourites.favourites()).toEqual([]);
      expect(snapshot().viewer.explorerFolders.folders()).toEqual([]);
    });

    it('opens a chosen folder in the Explorer once and shows the Folders section', async () => {
      const { controller, folders, snapshot } = createViewer();
      folders.pickedFolder = 'C:\\Docs';
      await controller.start();
      await controller.execute({ kind: 'toggleSidebar' });
      await controller.execute({ kind: 'toggleExplorerSection', section: 'folders' });

      await controller.execute({ kind: 'openFolder' });
      await controller.execute({ kind: 'openFolder' });

      const { explorerFolders, viewSettings } = snapshot().viewer;
      expect(explorerFolders.folders().map((folder) => folder.fileName)).toEqual(['Docs']);
      expect(viewSettings.isSidebarVisible).toBe(true);
      expect(viewSettings.collapsedExplorerSections).toEqual([]);
    });

    it('adds an opened folder to the favourites and removes it from the Explorer', async () => {
      const { controller, folders, snapshot } = createViewer();
      folders.pickedFolder = 'C:\\Docs';
      await controller.start();
      await controller.execute({ kind: 'openFolder' });
      const [folder] = snapshot().viewer.explorerFolders.folders();
      const canonicalKey = folder?.canonicalKey ?? '';

      await controller.execute({ kind: 'addExplorerFolderToFavourites', canonicalKey });
      await controller.execute({ kind: 'removeExplorerFolder', canonicalKey });

      expect(snapshot().viewer.favourites.isFavourite(canonicalKey)).toBe(true);
      expect(snapshot().viewer.explorerFolders.folders()).toEqual([]);
    });

    it('lists the subfolders and documents in a favourite folder', async () => {
      const { controller } = createViewer();
      await controller.start();

      const listing = await controller.listFolderContents('C:\\Docs');

      expect(listing.folders.map((folder) => folder.fileName)).toEqual(['Specs']);
      expect(listing.documents.map((document) => document.fileName)).toEqual(['Guide.md', 'Notes.md']);
    });

    it('watches the folders shown in the sidebar until they are hidden', async () => {
      const { controller, folderWatcher } = createViewer();
      await controller.start();

      const hideDocs = controller.showFolder('C:\\Docs');
      controller.showFolder('C:\\Docs\\Specs');
      hideDocs();

      expect(folderWatcher.watchedPaths).toEqual(['C:\\Docs\\Specs']);
    });

    it('publishes a new revision for a shown folder that changed on disk', async () => {
      const { controller, folderWatcher, snapshot } = createViewer();
      await controller.start();
      controller.showFolder('C:\\Docs');

      folderWatcher.reportChanges(['C:\\Docs']);

      expect(snapshot().folderRevisions.get('C:\\Docs')).toBe(1);
    });

    it('reloads every shown folder when asked to refresh', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();
      controller.showFolder('C:\\Docs');

      await controller.execute({ kind: 'refreshFolders' });

      expect(snapshot().folderRevisions.get('C:\\Docs')).toBe(1);
    });

    it('offers open, recent and favourite documents first, then documents in folders, each once', async () => {
      const { controller, folders, session } = createViewer({ startupPaths: [GUIDE] });
      folders.pickedFolder = 'C:\\Docs';
      await controller.start();
      await controller.execute({ kind: 'openFolder' });
      session.updateFavourites((favourites) =>
        favourites.add(InMemoryDocumentFiles.locationOf(NOTES), 'file'),
      );

      const documents = await controller.quickOpenDocuments();

      expect(documents.map((document) => document.displayPath)).toEqual([GUIDE, NOTES]);
    });

    it('searches a folder that is both opened and a favourite only once', async () => {
      const { controller, folders, session } = createViewer();
      folders.pickedFolder = 'C:\\Docs';
      const searchedFolders: (readonly string[])[] = [];
      const findDocuments = folders.findDocuments.bind(folders);
      folders.findDocuments = (folderPaths) => {
        searchedFolders.push(folderPaths);
        return findDocuments(folderPaths);
      };
      await controller.start();
      await controller.execute({ kind: 'openFolder' });
      session.updateFavourites((favourites) =>
        favourites.add(InMemoryDocumentFiles.locationOf('C:\\Docs'), 'folder'),
      );

      await controller.quickOpenDocuments();

      expect(searchedFolders).toEqual([['C:\\Docs']]);
    });

    it('offers only known documents when folders cannot be searched', async () => {
      const folders = new InMemoryFolders();
      folders.findDocuments = () => Promise.reject(new Error('unreachable'));
      folders.pickedFolder = 'C:\\Offline';
      const { controller } = createViewer({ startupPaths: [GUIDE], folders });
      await controller.start();
      await controller.execute({ kind: 'openFolder' });

      const documents = await controller.quickOpenDocuments();

      expect(documents.map((document) => document.fileName)).toEqual(['Guide.md']);
    });

    it('lists nothing when a folder cannot be read', async () => {
      const folders = new InMemoryFolders();
      folders.listFolderContents = () => Promise.reject(new Error('unreachable'));
      const { controller } = createViewer({ folders });
      await controller.start();

      const listing = await controller.listFolderContents('C:\\Offline');

      expect(listing).toEqual({ folders: [], documents: [] });
    });
  });

  describe('links', () => {
    it('opens a linked document in a new tab', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.openLink({ kind: 'document', href: 'Notes.md' }, activeKeyOf(snapshot()));

      expect(tabNames(snapshot())).toEqual(['Guide.md', 'Notes.md']);
      expect(snapshot().activeDocument?.fileName).toBe('Notes.md');
    });

    it('explains when a linked document cannot be opened', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.openLink({ kind: 'document', href: 'Missing.md' }, activeKeyOf(snapshot()));

      expect(snapshot().notice).toContain('could not be found');
    });

    it('asks before opening a web link and opens it only when confirmed', async () => {
      const { controller, links, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.openLink({ kind: 'external', href: 'https://example.com' }, activeKeyOf(snapshot()));
      expect(snapshot().externalLinkRequest).toBe('https://example.com');
      expect(links.openedExternalLinks).toEqual([]);
      controller.answerExternalLink(true);

      expect(links.openedExternalLinks).toEqual(['https://example.com']);
      expect(snapshot()).not.toHaveProperty('externalLinkRequest');
    });

    it('does not open a web link the user declined', async () => {
      const { controller, links, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.openLink({ kind: 'external', href: 'https://example.com' }, activeKeyOf(snapshot()));
      controller.answerExternalLink(false);

      expect(links.openedExternalLinks).toEqual([]);
    });
  });

  describe('editing', () => {
    const guideKey = InMemoryDocumentFiles.locationOf(GUIDE).canonicalKey;

    async function editGuide(text: string) {
      const viewer = createViewer({ startupPaths: [GUIDE] });
      await viewer.controller.start();
      await viewer.controller.execute({ kind: 'toggleEditing' });
      viewer.controller.updateEditedText(guideKey, text);
      return viewer;
    }

    it('switches the active document to editing and back, previewing the edited text', async () => {
      const { controller, snapshot } = await editGuide('# Guide\n\nAn edited line.');

      expect(snapshot().isActiveDocumentEditing).toBe(true);
      expect(snapshot().unsavedDocumentKeys.has(guideKey)).toBe(true);
      await controller.execute({ kind: 'toggleEditing' });

      await vi.waitFor(() => expect(snapshot().activeDocument?.html).toContain('An edited line.'));
      expect(snapshot().isActiveDocumentEditing).toBeUndefined();
    });

    it('keeps the outline up to date while typing without the preview beside the editor', async () => {
      const { controller, snapshot } = await editGuide('# Guide');
      await vi.advanceTimersByTimeAsync(OUTLINE_REFRESH_DELAY_MS);

      controller.updateEditedText(guideKey, '# Guide\n\n## New section');
      expect(snapshot().activeDocument?.outline).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(OUTLINE_REFRESH_DELAY_MS);

      expect(snapshot().activeDocument?.outline.map((entry) => [entry.text, entry.line])).toEqual([
        ['Guide', 0],
        ['New section', 2],
      ]);
    });

    it('keeps the outline up to date without making the whole html of a document in sections', async () => {
      const parts = Array.from(
        { length: 2000 },
        (_, index) => `## Part ${String(index)}\n\nText of a part, long enough for sections.`,
      );
      const { controller, documentFiles, snapshot } = createViewer({ startupPaths: [GUIDE] });
      documentFiles.write(GUIDE, parts.join('\n\n'));
      await controller.start();
      await controller.execute({ kind: 'toggleEditing' });
      const sectionHtmlSpies = (snapshot().activeDocument?.sections ?? []).map((section) =>
        vi.spyOn(section, 'html'),
      );

      controller.updateEditedText(guideKey, `# Added\n\n${parts.join('\n\n')}`);
      await vi.advanceTimersByTimeAsync(OUTLINE_REFRESH_DELAY_MS);

      expect(snapshot().activeDocument?.outline).toHaveLength(2001);
      expect(sectionHtmlSpies.length).toBeGreaterThan(1);
      expect(sectionHtmlSpies.filter((spy) => spy.mock.calls.length > 0)).toEqual([]);
    });

    it('a section moved in the outline opens the editor with the change unsaved', async () => {
      const viewer = createViewer({ startupPaths: [GUIDE] });
      await viewer.controller.start();
      viewer.controller.updateEditedText(guideKey, '# Guide\n\n## A\n\nOne.\n\n## B\n\nTwo.\n');

      await viewer.controller.execute({ kind: 'changeOutlineSection', line: 2, action: 'moveDown' });

      expect(viewer.snapshot().isActiveDocumentEditing).toBe(true);
      expect(viewer.snapshot().unsavedDocumentKeys.has(guideKey)).toBe(true);
    });

    it('sends a section move to the open editor so it can be undone there', async () => {
      const { controller, snapshot } = await editGuide('# Guide\n\n## A\n\nOne.\n\n## B\n\nTwo.\n');

      await controller.execute({ kind: 'changeOutlineSection', line: 2, action: 'demote' });

      expect(snapshot().editorRequest).toMatchObject({ kind: 'changeSection', line: 2, action: 'demote' });
    });

    it('says why a section cannot change', async () => {
      const { controller, snapshot } = await editGuide('# Guide\n');

      await controller.execute({ kind: 'changeOutlineSection', line: 0, action: 'promote' });

      expect(snapshot().notice).toBe('This section is already at the top level.');
    });

    it('saves edited text over the file and clears the unsaved mark', async () => {
      const { controller, documentFiles, snapshot } = await editGuide('# Saved guide');

      await controller.execute({ kind: 'saveDocument' });

      expect(documentFiles.textOf(GUIDE)).toBe('# Saved guide');
      expect(snapshot().unsavedDocumentKeys.size).toBe(0);
    });

    it('asks before closing a document with unsaved changes and forgets them when discarded', async () => {
      const { controller, snapshot } = await editGuide('# Unsaved');

      await controller.execute({ kind: 'closeActiveTab' });
      expect(snapshot().unsavedChanges?.fileNames).toEqual(['Guide.md']);
      await controller.answerUnsavedChanges('discard');

      expect(tabNames(snapshot())).toEqual([]);
      expect(snapshot().unsavedDocumentKeys.size).toBe(0);
    });

    it('asks before the window closes while a document has unsaved changes', async () => {
      const { controller } = await editGuide('# Unsaved');

      const closing = controller.confirmClosingWindow();
      await controller.answerUnsavedChanges('save');

      await expect(closing).resolves.toBe(true);
    });

    it('warns when another program changed the file and overwrites it when asked', async () => {
      const { controller, documentFiles, snapshot } = await editGuide('# Mine');
      documentFiles.write(GUIDE, '# Theirs');

      await controller.execute({ kind: 'saveDocument' });
      expect(snapshot().notice).toBe('Guide.md was changed by another program since you opened it.');
      const overwrite = snapshot().noticeActions?.find((action) => action.label === 'Overwrite');
      if (overwrite) await controller.runNoticeAction(overwrite);

      expect(documentFiles.textOf(GUIDE)).toBe('# Mine');
      expect(snapshot().unsavedDocumentKeys.size).toBe(0);
    });

    it('keeps edits when the file changes on disk, and reloads it on request', async () => {
      const { controller, documentFiles, watcher, snapshot } = await editGuide('# Mine');
      documentFiles.write(GUIDE, '# Theirs');

      watcher.reportChanges([GUIDE]);
      await vi.waitFor(() =>
        expect(snapshot().notice).toBe('Guide.md was changed by another program while you were editing it.'),
      );
      expect(snapshot().unsavedDocumentKeys.has(guideKey)).toBe(true);
      const reload = snapshot().noticeActions?.find((action) => action.label === 'Reload from Disk');
      if (reload) await controller.runNoticeAction(reload);

      expect(snapshot().unsavedDocumentKeys.size).toBe(0);
      expect(snapshot().editorRequest).toMatchObject({ kind: 'replaceText', text: '# Theirs' });
    });

    it('reloads a document from disk with F5, asking first when it has unsaved changes', async () => {
      const { controller, documentFiles, snapshot } = await editGuide('# Mine');
      documentFiles.write(GUIDE, '# Theirs');

      await controller.execute({ kind: 'reloadActiveDocument' });
      expect(snapshot().notice).toBe('Guide.md has unsaved changes. Reload it from disk and lose them?');
      const reload = snapshot().noticeActions?.find((action) => action.label === 'Reload from Disk');
      if (reload) await controller.runNoticeAction(reload);

      expect(snapshot().unsavedDocumentKeys.size).toBe(0);
      expect(snapshot().editorRequest).toMatchObject({ kind: 'replaceText', text: '# Theirs' });
    });

    it('shows the new text in the editor when a document without edits changes on disk', async () => {
      const { controller, documentFiles, watcher, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      await controller.execute({ kind: 'toggleEditing' });
      documentFiles.write(GUIDE, '# Updated elsewhere');

      watcher.reportChanges([GUIDE]);

      await vi.waitFor(() =>
        expect(snapshot().editorRequest).toMatchObject({ kind: 'replaceText', text: '# Updated elsewhere' }),
      );
      expect(snapshot().notice).toBeUndefined();
    });

    it('the clipboard read runs only from the menu command', async () => {
      const { controller, desktopShell, snapshot } = createViewer({ startupPaths: [GUIDE] });
      desktopShell.clipboardText = 'Area \\(x\\)';
      await controller.start();
      await controller.execute({ kind: 'pastePlainText' });
      const readsWhileShown = desktopShell.clipboardReads;
      await controller.execute({ kind: 'toggleEditing' });
      await controller.execute({ kind: 'runEditorCommand', command: 'undo' });
      const readsWhileEditing = desktopShell.clipboardReads;

      await controller.execute({ kind: 'pastePlainText' });

      expect(readsWhileShown).toBe(0);
      expect(readsWhileEditing).toBe(0);
      expect(desktopShell.clipboardReads).toBe(1);
      expect(snapshot().editorRequest).toMatchObject({ kind: 'insertPlainText', text: 'Area \\(x\\)' });
    });

    it('Paste as Plain Text drops the text when another document became active during the read', async () => {
      const { controller, desktopShell, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();
      controller.activateTab(guideKey);
      await controller.execute({ kind: 'toggleEditing' });
      controller.activateTab(InMemoryDocumentFiles.locationOf(NOTES).canonicalKey);
      await controller.execute({ kind: 'toggleEditing' });
      vi.spyOn(desktopShell, 'readClipboardText').mockImplementation(() => {
        controller.activateTab(guideKey);
        return Promise.resolve('meant for Notes');
      });

      await controller.execute({ kind: 'pastePlainText' });

      expect(snapshot().editorRequest?.kind).not.toBe('insertPlainText');
    });

    it('Paste as Plain Text names a clipboard over the editor limit', async () => {
      const { controller, desktopShell, snapshot } = createViewer({ startupPaths: [GUIDE] });
      vi.spyOn(desktopShell, 'readClipboardText').mockRejectedValue(new DocumentOpenError('tooLarge', ''));
      await controller.start();
      await controller.execute({ kind: 'toggleEditing' });

      await controller.execute({ kind: 'pastePlainText' });

      expect(snapshot().notice).toBe('The clipboard text is larger than 1 MB, so it was not pasted.');
      expect(snapshot().editorRequest?.kind).not.toBe('insertPlainText');
    });

    it('sends menu commands to the editor only while editing, with Find going to the editor', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.execute({ kind: 'runEditorCommand', command: 'undo' });
      expect(snapshot().editorRequest).toBeUndefined();
      await controller.execute({ kind: 'toggleEditing' });
      await controller.execute({ kind: 'showFind' });

      expect(snapshot().editorRequest).toMatchObject({ kind: 'command', command: 'find' });
      expect(snapshot().findRequest).toBeUndefined();
    });

    it('keeps text typed while a save is still writing the file', async () => {
      const { controller, documentFiles, snapshot } = await editGuide('# One');
      const writeFile = documentFiles.save.bind(documentFiles);
      let finishWriting: () => void = () => undefined;
      const writing = new Promise<void>((resolve) => (finishWriting = resolve));
      documentFiles.save = async (document) => {
        await writing;
        return writeFile(document);
      };

      const saving = controller.execute({ kind: 'saveDocument' });
      controller.updateEditedText(guideKey, '# One, two');
      finishWriting();
      await saving;

      expect(documentFiles.textOf(GUIDE)).toBe('# One');
      expect(snapshot().unsavedDocumentKeys.has(guideKey)).toBe(true);
    });

    it('warns when a background document with edits can no longer be read from disk', async () => {
      const { controller, documentFiles, watcher, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();
      controller.activateTab(guideKey);
      await controller.execute({ kind: 'toggleEditing' });
      controller.updateEditedText(guideKey, '# Mine');
      controller.activateTab(InMemoryDocumentFiles.locationOf(NOTES).canonicalKey);
      documentFiles.delete(GUIDE);

      watcher.reportChanges([GUIDE]);

      await vi.waitFor(() =>
        expect(snapshot().notice).toBe('Guide.md was changed by another program while you were editing it.'),
      );
      expect(snapshot().unsavedDocumentKeys.has(guideKey)).toBe(true);
    });

    it('gives each editor the text reloaded for it when several documents change at once', async () => {
      const { controller, documentFiles, watcher, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();
      await controller.execute({ kind: 'toggleEditing' });
      controller.activateTab(guideKey);
      await controller.execute({ kind: 'toggleEditing' });
      documentFiles.write(GUIDE, '# Guide changed');
      documentFiles.write(NOTES, '# Notes changed');

      watcher.reportChanges([GUIDE, NOTES]);
      await vi.waitFor(() =>
        expect(snapshot().editorRequest).toMatchObject({ kind: 'replaceText', text: '# Guide changed' }),
      );
      controller.activateTab(InMemoryDocumentFiles.locationOf(NOTES).canonicalKey);

      await vi.waitFor(() =>
        expect(snapshot().editorRequest).toMatchObject({ kind: 'replaceText', text: '# Notes changed' }),
      );
    });

    it('stays in the editor after saving a new document under a name', async () => {
      const { controller, documentFiles, snapshot } = createViewer();
      await controller.start();
      controller.openAsNewDocument('# Table');
      await controller.execute({ kind: 'toggleEditing' });
      documentFiles.saveAsChoices.push('C:\\Docs\\Table.md');

      await controller.execute({ kind: 'saveDocument' });

      expect(snapshot().viewer.tabStrip.activeTab()?.location.fileName).toBe('Table.md');
      expect(snapshot().isActiveDocumentEditing).toBe(true);
    });

    it('reverts to the saved text', async () => {
      const { controller, snapshot } = await editGuide('# Unwanted');

      await controller.execute({ kind: 'revertDocument' });

      expect(snapshot().unsavedDocumentKeys.size).toBe(0);
      expect(snapshot().editorRequest).toMatchObject({ kind: 'replaceText', text: '# Guide' });
    });

    it('treats edits that restore the saved text as no change', async () => {
      const { controller, snapshot } = await editGuide('# Changed');

      controller.updateEditedText(guideKey, '# Guide');

      expect(snapshot().unsavedDocumentKeys.size).toBe(0);
    });
  });

  describe('live reload', () => {
    it('watches exactly the open documents', async () => {
      const { controller, watcher } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();

      await controller.execute({ kind: 'closeActiveTab' });

      expect(watcher.watchedPaths).toEqual([GUIDE]);
    });

    it('shows the new text when the active document changes on disk', async () => {
      const { controller, documentFiles, watcher, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      documentFiles.write(GUIDE, '# Guide, second edition');

      watcher.reportChanges([GUIDE]);

      await vi.waitFor(() => expect(snapshot().activeDocument?.html).toContain('second edition'));
    });

    it('marks a tab as missing when its file is deleted by another program', async () => {
      const { controller, documentFiles, watcher, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();
      const guideKey = snapshot().viewer.tabStrip.tabs()[0]?.location.canonicalKey ?? '';
      documentFiles.delete(GUIDE);

      watcher.reportChanges([GUIDE]);

      await vi.waitFor(() => expect(snapshot().pathStatuses.get(guideKey)).toBe('missing'));
    });

    it('explains when the active document was deleted by another program', async () => {
      const { controller, documentFiles, watcher, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      documentFiles.delete(GUIDE);

      watcher.reportChanges([GUIDE]);

      await vi.waitFor(() => expect(snapshot().notice).toContain('could not be found'));
    });
  });

  describe('preview beside the editor', () => {
    const guideKey = InMemoryDocumentFiles.locationOf(GUIDE).canonicalKey;

    it('opens the editor with the preview beside it, marking blocks with their source lines', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.execute({ kind: 'togglePreviewBesideEditor' });

      expect(snapshot().viewer.viewSettings.isPreviewBesideEditor).toBe(true);
      expect(snapshot().isActiveDocumentEditing).toBe(true);
      await vi.waitFor(() => expect(snapshot().activeDocument?.html).toContain('data-mdx-source-line="0"'));
    });

    it('shows the edited text in the preview once typing pauses', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      await controller.execute({ kind: 'togglePreviewBesideEditor' });

      controller.updateEditedText(guideKey, '# Guide edited live');
      expect(snapshot().activeDocument?.html).not.toContain('Guide edited live');
      await vi.advanceTimersByTimeAsync(LIVE_PREVIEW_DELAY_MS);

      expect(snapshot().activeDocument?.html).toContain('Guide edited live');
    });

    it('keeps the editor open when the preview beside it is hidden again', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      await controller.execute({ kind: 'togglePreviewBesideEditor' });

      await controller.execute({ kind: 'togglePreviewBesideEditor' });

      expect(snapshot().viewer.viewSettings.isPreviewBesideEditor).toBe(false);
      expect(snapshot().isActiveDocumentEditing).toBe(true);
    });
  });

  describe('document mode', () => {
    async function startOnGuide() {
      const viewer = createViewer({ startupPaths: [GUIDE] });
      await viewer.controller.start();
      return viewer;
    }

    it('split opens the editor with the preview beside it', async () => {
      const { controller, snapshot } = await startOnGuide();

      await controller.execute({ kind: 'showDocumentMode', mode: 'split' });

      expect(snapshot().isActiveDocumentEditing).toBe(true);
      expect(snapshot().viewer.viewSettings.isPreviewBesideEditor).toBe(true);
    });

    it('edit keeps the editor open and hides the preview beside it', async () => {
      const { controller, snapshot } = await startOnGuide();
      await controller.execute({ kind: 'showDocumentMode', mode: 'split' });

      await controller.execute({ kind: 'showDocumentMode', mode: 'edit' });

      expect(snapshot().isActiveDocumentEditing).toBe(true);
      expect(snapshot().viewer.viewSettings.isPreviewBesideEditor).toBe(false);
    });

    it('preview closes the editor and keeps the side by side choice for the next edit', async () => {
      const { controller, snapshot } = await startOnGuide();
      await controller.execute({ kind: 'showDocumentMode', mode: 'split' });

      await controller.execute({ kind: 'showDocumentMode', mode: 'preview' });

      expect(snapshot().isActiveDocumentEditing).toBeUndefined();
      expect(snapshot().viewer.viewSettings.isPreviewBesideEditor).toBe(true);
    });

    it('choosing edit while editing keeps the editor open', async () => {
      const { controller, snapshot } = await startOnGuide();
      await controller.execute({ kind: 'showDocumentMode', mode: 'edit' });

      await controller.execute({ kind: 'showDocumentMode', mode: 'edit' });

      expect(snapshot().isActiveDocumentEditing).toBe(true);
      expect(snapshot().viewer.viewSettings.isPreviewBesideEditor).toBe(false);
    });

    it('choosing preview while previewing keeps the editor closed', async () => {
      const { controller, snapshot } = await startOnGuide();

      await controller.execute({ kind: 'showDocumentMode', mode: 'preview' });

      expect(snapshot().isActiveDocumentEditing).toBeUndefined();
    });

    it('leaves the side by side choice alone while no document is shown', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'showDocumentMode', mode: 'split' });

      expect(snapshot().viewer.viewSettings.isPreviewBesideEditor).toBe(false);
    });

    describe('on a document too large for rich text', () => {
      const SOURCE_NOTICE = 'Guide.md is larger than 1 MB, so it is edited in Source mode.';

      async function startOnLargeGuide() {
        const viewer = createViewer({ startupPaths: [GUIDE] });
        viewer.documentFiles.write(GUIDE, 'a'.repeat(MAX_RICH_TEXT_DOCUMENT_BYTES + 1));
        await viewer.controller.start();
        return viewer;
      }

      it('opening the editor says it is edited in source', async () => {
        const { controller, snapshot } = await startOnLargeGuide();

        await controller.execute({ kind: 'toggleEditing' });

        expect(snapshot().notice).toBe(SOURCE_NOTICE);
      });

      it.each(['edit', 'split'] as const)('choosing %s says it is edited in source', async (mode) => {
        const { controller, snapshot } = await startOnLargeGuide();

        await controller.execute({ kind: 'showDocumentMode', mode });

        expect(snapshot().notice).toBe(SOURCE_NOTICE);
      });

      it('showing the preview beside the editor says it is edited in source', async () => {
        const { controller, snapshot } = await startOnLargeGuide();
        expect(snapshot()).not.toHaveProperty('notice');

        await controller.execute({ kind: 'togglePreviewBesideEditor' });

        expect(snapshot().notice).toBe(SOURCE_NOTICE);
      });

      it('editing its properties says it is edited in source', async () => {
        const { controller, snapshot } = await startOnLargeGuide();

        await controller.execute({ kind: 'editPropertiesInNote' });

        expect(snapshot().notice).toBe(SOURCE_NOTICE);
      });

      it('inserting a snippet says it is edited in source', async () => {
        const { controller, snapshot } = await startOnLargeGuide();
        const snippet = { id: 'user.1', name: 'Sign-off', trigger: 'sig', body: 'Best' };
        await controller.execute({ kind: 'saveSnippet', snippet });

        await controller.execute({ kind: 'insertSnippet', snippetId: 'user.1' });

        expect(snapshot().notice).toBe(SOURCE_NOTICE);
      });

      it('moving an outline section says it is edited in source', async () => {
        const viewer = createViewer({ startupPaths: [GUIDE] });
        const padding = 'a'.repeat(MAX_RICH_TEXT_DOCUMENT_BYTES + 1);
        viewer.documentFiles.write(GUIDE, `# One\n\n${padding}\n\n# Two\n`);
        await viewer.controller.start();

        await viewer.controller.execute({ kind: 'changeOutlineSection', line: 0, action: 'moveDown' });

        expect(viewer.snapshot().notice).toBe(SOURCE_NOTICE);
      });
    });
  });

  describe('back and forward', () => {
    it('returns to the documents shown before and after', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();

      await controller.execute({ kind: 'goBack' });
      expect(snapshot().viewer.tabStrip.activeTab()?.location.fileName).toBe('Guide.md');
      await controller.execute({ kind: 'goForward' });

      expect(snapshot().viewer.tabStrip.activeTab()?.location.fileName).toBe('Notes.md');
    });

    it('opens a closed document again when going back to it', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();
      await controller.execute({ kind: 'activateTabNumber', numberKey: 1 });
      await controller.execute({ kind: 'closeActiveTab' });

      await controller.execute({ kind: 'goBack' });

      await vi.waitFor(() =>
        expect(snapshot().viewer.tabStrip.activeTab()?.location.fileName).toBe('Guide.md'),
      );
      expect(tabNames(snapshot())).toEqual(['Notes.md', 'Guide.md']);
    });
  });

  describe('paths and window', () => {
    it('copies a path and shows it in File Explorer', async () => {
      const { controller, desktopShell } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'copyPath', path: GUIDE });
      await controller.execute({ kind: 'revealInFileManager', path: GUIDE });

      expect(desktopShell.clipboardText).toBe(GUIDE);
      expect(desktopShell.revealedPaths).toEqual([GUIDE]);
    });

    it('explains when an item cannot be shown in File Explorer', async () => {
      const { controller, desktopShell, snapshot } = createViewer();
      desktopShell.unrevealablePaths.add(GUIDE);
      await controller.start();

      await controller.execute({ kind: 'revealInFileManager', path: GUIDE });

      expect(snapshot().notice).toContain('could not be shown in File Explorer');
    });

    it('asks the shown document to copy itself as HTML, each time again', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();
      await controller.openDocuments([GUIDE]);

      await controller.execute({ kind: 'copyAsHtml' });
      await controller.execute({ kind: 'copyAsHtml' });

      expect(snapshot().copyAsHtmlRequest).toBe(2);
    });

    it('does not ask to copy as HTML without a document', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'copyAsHtml' });

      expect(snapshot().copyAsHtmlRequest).toBeUndefined();
    });

    it('puts copied HTML on the clipboard, or explains why it could not', async () => {
      const { controller, desktopShell, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'copyHtml', html: '<h1>Guide</h1>' });
      desktopShell.isClipboardBlocked = true;
      await controller.execute({ kind: 'copyHtml', html: '<h1>Other</h1>' });

      expect(desktopShell.clipboardHtml).toBe('<h1>Guide</h1>');
      expect(snapshot().notice).toBe('The document could not be copied to the clipboard.');
    });

    it('asks the shown document for an export, then saves it with a matching file name', async () => {
      const { controller, documentExport, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.execute({ kind: 'exportDocument', format: 'html' });
      expect(snapshot().exportRequest).toEqual({ format: 'html', number: 1 });
      await controller.execute({ kind: 'saveExport', format: 'html', contents: '<html></html>' });

      expect(documentExport.exported).toEqual([
        { contents: '<html></html>', suggestedFileName: 'Guide.html', format: 'html' },
      ]);
      expect(snapshot().notice).toBe('Exported to C:\\Exports\\Guide.html.');
    });

    it('says when an export fails, and nothing when it is cancelled', async () => {
      const { controller, documentExport, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      documentExport.chosenFolder = undefined;

      await controller.execute({ kind: 'saveExport', format: 'plainText', contents: 'Guide' });
      expect(snapshot().notice).toBeUndefined();
      documentExport.isFailing = true;
      await controller.execute({ kind: 'saveExport', format: 'plainText', contents: 'Guide' });

      expect(snapshot().notice).toBe('Guide.md could not be exported.');
    });

    it('switches full screen on and off', async () => {
      const { controller, desktopShell } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'toggleFullScreen' });

      expect(desktopShell.isFullScreen).toBe(true);
    });
  });

  describe('new documents and saving', () => {
    const TABLE = 'C:\\Docs\\Table.md';

    it('opens an empty new document in the editor', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'newDocument' });

      expect(tabNames(snapshot())).toEqual(['Untitled-1.md']);
      expect(snapshot().isActiveDocumentEditing).toBe(true);
    });

    it('closes an empty new document without asking to save it', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();
      await controller.execute({ kind: 'newDocument' });

      await controller.execute({ kind: 'closeActiveTab' });

      expect(snapshot().unsavedChanges).toBeUndefined();
      expect(tabNames(snapshot())).toEqual([]);
    });

    async function viewerWithNewDocument(startupPaths: string[] = []) {
      const viewer = createViewer({ startupPaths });
      await viewer.controller.start();
      await viewer.controller.execute({ kind: 'showPasteTable' });
      viewer.controller.openAsNewDocument('| a |\n| - |');
      await vi.waitFor(() => expect(viewer.snapshot().activeDocument?.isUntitled).toBe(true));
      return viewer;
    }

    it('opens a converted table as a new document and closes the converter', async () => {
      const { snapshot } = await viewerWithNewDocument();

      expect(tabNames(snapshot())).toEqual(['Untitled-1.md']);
      expect(snapshot().activeDocument?.html).toContain('<table>');
      expect(snapshot()).not.toHaveProperty('openDialog');
    });

    it('saves a new document with Save and shows the saved file in its tab', async () => {
      const { controller, documentFiles, snapshot } = await viewerWithNewDocument();
      documentFiles.saveAsChoices.push(TABLE);

      await controller.execute({ kind: 'saveDocument' });

      await vi.waitFor(() => expect(tabNames(snapshot())).toEqual(['Table.md']));
      expect(snapshot().activeDocument?.isUntitled).toBe(false);
    });

    it('does nothing on Save for a document that already has a file', async () => {
      const { controller, documentFiles } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.execute({ kind: 'saveDocument' });

      expect(documentFiles.savedSources).toEqual([]);
    });

    it('saves a copy of an opened document with Save As', async () => {
      const { controller, documentFiles, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      documentFiles.saveAsChoices.push('C:\\Docs\\Copy.md');

      await controller.execute({ kind: 'saveDocumentAs' });

      expect(documentFiles.savedSources).toEqual([{ kind: 'copy', path: GUIDE }]);
      await vi.waitFor(() => expect(tabNames(snapshot())).toEqual(['Copy.md']));
    });

    it('saves every new document with Save All and stops when the user cancels', async () => {
      const { controller, documentFiles, snapshot } = await viewerWithNewDocument([GUIDE]);
      controller.openAsNewDocument('| b |');
      controller.openAsNewDocument('| c |');
      documentFiles.saveAsChoices.push(TABLE, undefined);

      await controller.execute({ kind: 'saveAllDocuments' });

      expect(documentFiles.savedSources).toHaveLength(2);
      await vi.waitFor(() =>
        expect(tabNames(snapshot())).toEqual(['Guide.md', 'Table.md', 'Untitled-2.md', 'Untitled-3.md']),
      );
    });

    it('asks before closing a new document, and closes it without saving on Don’t Save', async () => {
      const { controller, documentFiles, snapshot } = await viewerWithNewDocument([GUIDE]);

      await controller.execute({ kind: 'closeActiveTab' });
      expect(snapshot().unsavedChanges).toEqual({ fileNames: ['Untitled-1.md'] });
      expect(tabNames(snapshot())).toEqual(['Guide.md', 'Untitled-1.md']);
      await controller.answerUnsavedChanges('discard');

      expect(snapshot()).not.toHaveProperty('unsavedChanges');
      expect(tabNames(snapshot())).toEqual(['Guide.md']);
      expect(documentFiles.savedSources).toEqual([]);
    });

    it('saves a new document before closing it on Save', async () => {
      const { controller, documentFiles, snapshot } = await viewerWithNewDocument([GUIDE]);
      documentFiles.saveAsChoices.push(TABLE);

      await controller.execute({ kind: 'closeActiveTab' });
      await controller.answerUnsavedChanges('save');

      expect(tabNames(snapshot())).toEqual(['Guide.md']);
      expect(await documentFiles.open(TABLE)).toMatchObject({ text: '| a |\n| - |' });
    });

    it('keeps a new document open when the user cancels, or cancels the Save dialog', async () => {
      const { controller, snapshot } = await viewerWithNewDocument();

      await controller.execute({ kind: 'closeActiveTab' });
      await controller.answerUnsavedChanges('cancel');
      await controller.execute({ kind: 'closeActiveTab' });
      await controller.answerUnsavedChanges('save');

      expect(tabNames(snapshot())).toEqual(['Untitled-1.md']);
    });

    it('closes other saved tabs without asking', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();

      await controller.execute({ kind: 'closeInactiveTabs' });

      expect(snapshot()).not.toHaveProperty('unsavedChanges');
      expect(tabNames(snapshot())).toEqual(['Notes.md']);
    });

    it('asks before the window closes and lets it close after Don’t Save', async () => {
      const { controller } = await viewerWithNewDocument();

      expect(controller.hasUnsavedDocuments()).toBe(true);
      const mayClose = controller.confirmClosingWindow();
      await controller.answerUnsavedChanges('discard');

      expect(await mayClose).toBe(true);
    });

    it('keeps the window open when the user cancels closing it', async () => {
      const { controller } = await viewerWithNewDocument();

      const mayClose = controller.confirmClosingWindow();
      await controller.answerUnsavedChanges('cancel');

      expect(await mayClose).toBe(false);
    });

    it('reports a save that fails', async () => {
      const { controller, documentFiles, snapshot } = await viewerWithNewDocument();
      documentFiles.saveAs = () => Promise.reject(new Error('disk full'));

      await controller.execute({ kind: 'saveDocument' });

      expect(snapshot().notice).toContain('Untitled-1.md could not be saved');
    });

    it('never stars, watches or checks the file status of a new document', async () => {
      const { controller, watcher, snapshot } = await viewerWithNewDocument([GUIDE]);

      await controller.execute({ kind: 'toggleFavourite' });
      await vi.advanceTimersByTimeAsync(0);

      expect(snapshot().viewer.favourites.favourites()).toEqual([]);
      expect(watcher.watchedPaths).toEqual([GUIDE]);
      expect([...snapshot().pathStatuses.keys()]).not.toContain('untitled:1');
    });
  });

  describe('app menu', () => {
    it('runs the command of a chosen menu item', async () => {
      const { controller, menu, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();

      menu.choose('closeActiveTab');

      await vi.waitFor(() => expect(tabNames(snapshot())).toEqual(['Guide.md']));
    });

    it('shows the current view settings in the menu and keeps them up to date', async () => {
      const { controller, menu } = createViewer();
      await controller.start();
      expect(menu.shownViewState).toEqual({
        theme: 'system',
        readingWidth: 'medium',
        typography: 'github',
        editingMode: 'richText',
        isSidebarVisible: true,
        isOutlineVisible: false,
        isStatusBarVisible: true,
        isToolbarVisible: true,
        isSourceView: false,
        isPreviewBesideEditor: false,
        isShowingHiddenCharacters: false,
      });

      menu.choose('theme.dark');

      await vi.waitFor(() => expect(menu.shownViewState?.theme).toBe('dark'));
    });

    it('View menu checks the current mode', async () => {
      const { controller, menu } = createViewer();
      await controller.start();

      menu.choose('editingMode.source');

      await vi.waitFor(() => expect(menu.shownViewState?.editingMode).toBe('source'));
    });

    it('checks Source View in the menu while the source is shown', async () => {
      const { controller, menu } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.execute({ kind: 'toggleSourceView' });

      expect(menu.shownViewState?.isSourceView).toBe(true);
    });

    it('lists recent documents under Open Recent and opens the chosen one', async () => {
      const { controller, menu, snapshot } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();
      await controller.execute({ kind: 'closeActiveTab' });
      await vi.waitFor(() => expect(menu.shownRecentFiles).toEqual([NOTES, GUIDE]));

      menu.choose('openRecent.0');

      await vi.waitFor(() => expect(tabNames(snapshot())).toEqual(['Guide.md', 'Notes.md']));
    });

    it('ignores an Open Recent item that is no longer in the list', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'openRecentFileAt', index: 5 });

      expect(tabNames(snapshot())).toEqual([]);
    });

    it('opens find from the menu, asks to refocus it when opened again, and closes it', async () => {
      const { controller, menu, snapshot } = createViewer();
      await controller.start();

      menu.choose('showFind');
      await vi.waitFor(() => expect(snapshot().findRequest).toBe(1));
      menu.choose('showFind');
      await vi.waitFor(() => expect(snapshot().findRequest).toBe(2));
      controller.closeFind();

      expect(snapshot()).not.toHaveProperty('findRequest');
    });

    it('opens and closes the About dialog', async () => {
      const { controller, menu, snapshot } = createViewer();
      await controller.start();

      menu.choose('showAbout');
      await vi.waitFor(() => expect(snapshot().openDialog).toBe('about'));
      controller.closeDialog();

      expect(snapshot()).not.toHaveProperty('openDialog');
    });

    it('opens the keyboard shortcuts from the Help menu', async () => {
      const { controller, menu, snapshot } = createViewer();
      await controller.start();

      menu.choose('showKeyboardShortcuts');

      await vi.waitFor(() => expect(snapshot().openDialog).toBe('keyboardShortcuts'));
    });

    it('asks before clearing all data, then forgets the session and says so', async () => {
      const { controller, snapshot, appState } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      await controller.execute({ kind: 'toggleFavourite' });

      await controller.execute({ kind: 'confirmClearAllData' });
      expect(snapshot().openDialog).toBe('clearAllData');
      await controller.execute({ kind: 'clearAllData' });

      expect(snapshot().openDialog).toBeUndefined();
      expect(snapshot().viewer.tabStrip.tabs()).toEqual([]);
      expect(snapshot().viewer.favourites.favourites()).toEqual([]);
      expect(snapshot().viewer.recentFiles.entries()).toEqual([]);
      expect(appState.backupRemovalCount).toBe(1);
      expect(snapshot().notice).toBe('All MDX data on this PC was cleared.');
    });

    it('does not clear all data while a document has unsaved changes', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      await controller.execute({ kind: 'toggleEditing' });
      controller.updateEditedText(snapshot().activeDocument?.canonicalKey ?? '', '# Changed');

      await controller.execute({ kind: 'confirmClearAllData' });
      await controller.execute({ kind: 'clearAllData' });

      expect(snapshot().openDialog).toBeUndefined();
      expect(snapshot().viewer.tabStrip.tabs()).toHaveLength(1);
      expect(snapshot().notice).toContain('unsaved changes');
    });

    it('remembers a chosen language and says it shows after a restart', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'setLanguage', language: 'en-XA' });

      expect(snapshot().viewer.viewSettings.language).toBe('en-XA');
      expect(snapshot().notice).toBe('MDX will use the new language the next time it starts.');
    });

    it('says nothing when the same language is chosen again', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'setLanguage', language: 'system' });

      expect(snapshot().notice).toBeUndefined();
    });

    it('opens Settings from the File menu', async () => {
      const { controller, menu, snapshot } = createViewer();
      await controller.start();

      menu.choose('showSettings');

      await vi.waitFor(() => expect(snapshot().openDialog).toBe('settings'));
    });
  });

  describe('reopen with encoding', () => {
    it('reopens the active document with the chosen encoding and shows it in the status bar', async () => {
      const { controller, documentFiles, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();

      await controller.execute({ kind: 'reopenWithEncoding', encoding: 'windows-1252' });

      await vi.waitFor(() => expect(snapshot().activeDocument?.encoding).toBe('windows-1252'));
      expect(documentFiles.openedEncodings.at(-1)).toBe('windows-1252');
    });

    it('reports a document that cannot be reopened', async () => {
      const { controller, documentFiles, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      documentFiles.delete(GUIDE);

      await controller.execute({ kind: 'reopenWithEncoding', encoding: 'big5' });

      expect(snapshot().notice).toContain('could not be reopened with that encoding');
    });
  });

  describe('recent files that have moved', () => {
    const MOVED = 'C:\\Archive\\Guide.md';

    async function viewerWithMovedGuide() {
      const viewer = createViewer({ startupPaths: [GUIDE] });
      await viewer.controller.start();
      await viewer.controller.execute({ kind: 'toggleFavourite' });
      await viewer.controller.execute({ kind: 'closeActiveTab' });
      viewer.documentFiles.delete(GUIDE);
      viewer.documentFiles.write(MOVED, '# Guide');
      const [guide] = viewer.session.currentState().recentFiles.entries();
      if (!guide) throw new Error('Guide.md is missing from recent files');
      await viewer.controller.openRecentFile(guide);
      return viewer;
    }

    it('offers Locate and Remove when a recent file cannot be found', async () => {
      const { snapshot } = await viewerWithMovedGuide();

      expect(snapshot().notice).toContain('could not be found');
      expect(snapshot().noticeActions?.map((action) => action.label)).toEqual([
        'Locate…',
        'Remove from List',
      ]);
    });

    it('points the recent file and the favourite at the located file and opens it', async () => {
      const { controller, requests, session, snapshot } = await viewerWithMovedGuide();
      requests.pickedPaths = [MOVED];
      const [locate] = snapshot().noticeActions ?? [];
      if (!locate) throw new Error('no Locate action');

      await controller.runNoticeAction(locate);

      const { recentFiles, favourites } = session.currentState();
      expect(recentFiles.entries().map((file) => file.location.displayPath)).toEqual([MOVED]);
      expect(favourites.favourites().map((favourite) => favourite.location.displayPath)).toEqual([MOVED]);
      expect(tabNames(snapshot())).toEqual(['Guide.md']);
      expect(snapshot()).not.toHaveProperty('notice');
    });

    it('removes the recent file when the user chooses Remove', async () => {
      const { controller, session, snapshot } = await viewerWithMovedGuide();
      const remove = snapshot().noticeActions?.[1];
      if (!remove) throw new Error('no Remove action');

      await controller.runNoticeAction(remove);

      expect(session.currentState().recentFiles.entries()).toEqual([]);
    });
  });

  describe('favourites file', () => {
    it('exports the favourites and says where they were saved', async () => {
      const { controller, favouritesFile, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      await controller.execute({ kind: 'toggleFavourite' });
      favouritesFile.exportPath = 'C:\\Backup\\favourites.json';

      await controller.execute({ kind: 'exportFavourites' });

      const [exported] = favouritesFile.exportedFiles;
      expect(exported?.suggestedFileName).toBe('MDX favourites.json');
      expect(
        parseFavouritesFile(exported?.contents ?? '')
          ?.favourites()
          .map((f) => f.location.fileName),
      ).toEqual(['Guide.md']);
      expect(snapshot().notice).toBe('Favourites exported to C:\\Backup\\favourites.json.');
    });

    it('says nothing when the user cancels the export', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'exportFavourites' });

      expect(snapshot()).not.toHaveProperty('notice');
    });

    it('imports favourites, adding only the ones that are new', async () => {
      const { controller, favouritesFile, session, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      await controller.execute({ kind: 'toggleFavourite' });
      const exported = FavouritesList.empty()
        .add(InMemoryDocumentFiles.locationOf(GUIDE), 'file')
        .add(InMemoryDocumentFiles.locationOf(NOTES), 'file');
      favouritesFile.importedText = toFavouritesFile(exported);

      await controller.execute({ kind: 'importFavourites' });

      expect(
        session
          .currentState()
          .favourites.favourites()
          .map((favourite) => favourite.location.fileName),
      ).toEqual(['Guide.md', 'Notes.md']);
      expect(snapshot().notice).toBe('Imported 1 favourite.');
    });

    it('rejects a file that is not an exported favourites file', async () => {
      const { controller, favouritesFile, snapshot } = createViewer();
      await controller.start();
      favouritesFile.importedText = '{"hello":"world"}';

      await controller.execute({ kind: 'importFavourites' });

      expect(snapshot().notice).toBe('That file is not a favourites file exported from MDX.');
    });
  });

  describe('sidebar', () => {
    it('renames, reorders and removes favourites and manages recent files through commands', async () => {
      const { controller, session } = createViewer({ startupPaths: [GUIDE, NOTES] });
      await controller.start();
      await controller.execute({ kind: 'toggleFavourite' });
      const notesKey = session.currentState().tabStrip.activeTab()?.location.canonicalKey ?? '';

      await controller.execute({ kind: 'renameFavourite', canonicalKey: notesKey, label: 'My notes' });
      await controller.execute({ kind: 'pinRecentFile', canonicalKey: notesKey });
      await controller.execute({ kind: 'clearUnpinnedRecentFiles' });

      expect(session.currentState().favourites.favourites()[0]?.label).toBe('My notes');
      expect(
        session
          .currentState()
          .recentFiles.entries()
          .map((entry) => entry.location.fileName),
      ).toEqual(['Notes.md']);
    });

    it('reports favourites and recent files whose files have disappeared', async () => {
      const first = createViewer({ startupPaths: [GUIDE] });
      await first.controller.start();
      await first.controller.execute({ kind: 'toggleFavourite' });
      await first.controller.execute({ kind: 'closeActiveTab' });
      await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);
      first.controller.stop();

      const second = createViewer({ appState: first.appState });
      second.documentFiles.delete(GUIDE);
      await second.controller.start();

      await vi.waitFor(() => expect([...second.snapshot().pathStatuses.values()]).toEqual(['missing']));
    });
  });

  describe('workspace kinds', () => {
    const ALL_KINDS_BUILT: readonly WorkspaceKind[] = [
      { id: 'markdownViewer', availability: 'built' },
      { id: 'notes', availability: 'built' },
      { id: 'specViewer', availability: 'built' },
    ];

    async function viewerWithKinds(enabledKindIds: string[], activeKindId: string) {
      const viewer = createViewer();
      await viewer.controller.start();
      viewer.session.updateWorkspaceKinds(() =>
        WorkspaceKindsState.fromSaved({ enabledKindIds, activeKindId }, ALL_KINDS_BUILT),
      );
      return viewer;
    }

    it('announces the kind shown after switching kind', async () => {
      const { controller, snapshot } = await viewerWithKinds(['markdownViewer', 'notes'], 'markdownViewer');

      await controller.execute({ kind: 'switchWorkspaceKind', kindId: 'notes' });

      expect(snapshot().viewer.workspaceKinds.activeKindId()).toBe('notes');
      expect(snapshot().notice).toBe('Showing Notes.');
    });

    it('announces nothing when the active kind is chosen', async () => {
      const { controller, snapshot } = await viewerWithKinds(['markdownViewer', 'notes'], 'markdownViewer');

      await controller.execute({ kind: 'switchWorkspaceKind', kindId: 'markdownViewer' });

      expect(snapshot().viewer.workspaceKinds.activeKindId()).toBe('markdownViewer');
      expect(snapshot().notice).toBeUndefined();
    });

    it('announces both kinds when the active kind is turned off', async () => {
      const { controller, snapshot } = await viewerWithKinds(
        ['markdownViewer', 'notes', 'specViewer'],
        'notes',
      );

      await controller.execute({ kind: 'setWorkspaceKindEnabled', kindId: 'notes', isEnabled: false });

      expect(snapshot().viewer.workspaceKinds.activeKindId()).toBe('specViewer');
      expect(snapshot().notice).toBe('Notes is off. Showing Spec viewer.');
    });

    it('announces why the last enabled kind stays on', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({
        kind: 'setWorkspaceKindEnabled',
        kindId: 'markdownViewer',
        isEnabled: false,
      });

      expect(snapshot().viewer.workspaceKinds.enabledKindIds()).toEqual(['markdownViewer']);
      expect(snapshot().notice).toBe('At least one kind stays on.');
    });

    it('lets closing go on once the deadline passes though a kind has not finished stopping', async () => {
      const viewer = createViewer({ loadSpecViewerCode: () => new Promise<never>(() => undefined) });
      await viewer.controller.start();
      viewer.session.updateWorkspaceKinds(() =>
        WorkspaceKindsState.fromSaved(
          { enabledKindIds: ['markdownViewer', 'specViewer'], activeKindId: 'markdownViewer' },
          ALL_KINDS_BUILT,
        ),
      );
      await viewer.controller.execute({
        kind: 'setWorkspaceKindEnabled',
        kindId: 'specViewer',
        isEnabled: false,
      });

      let hasSettled = false;
      const settling = viewer.controller.settleTurnedOffKinds().then(() => (hasSettled = true));
      await vi.advanceTimersByTimeAsync(SETTLE_TURNED_OFF_KINDS_WITHIN_MS - 1);
      const hasSettledEarly = hasSettled;
      await vi.advanceTimersByTimeAsync(1);
      await settling;

      expect(hasSettledEarly).toBe(false);
      expect(hasSettled).toBe(true);
    });

    it('turns a kind on without an announcement', async () => {
      const { controller, snapshot } = await viewerWithKinds(['markdownViewer'], 'markdownViewer');

      await controller.execute({ kind: 'setWorkspaceKindEnabled', kindId: 'specViewer', isEnabled: true });

      expect(snapshot().viewer.workspaceKinds.enabledKindIds()).toEqual(['markdownViewer', 'specViewer']);
      expect(snapshot().notice).toBeUndefined();
    });

    it('opens the control wheel and closes it when asked again', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'toggleControlWheel' });
      const openedDialog = snapshot().openDialog;
      await controller.execute({ kind: 'toggleControlWheel' });

      expect(openedDialog).toBe('controlWheel');
      expect(snapshot().openDialog).toBeUndefined();
    });

    it('closes the control wheel when another dialog opens', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'toggleControlWheel' });
      await controller.execute({ kind: 'showSettings' });

      expect(snapshot().openDialog).toBe('settings');
    });

    it('saves kind changes', async () => {
      const { controller, appState } = await viewerWithKinds(['markdownViewer', 'notes'], 'markdownViewer');

      await controller.execute({ kind: 'switchWorkspaceKind', kindId: 'notes' });
      await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);

      expect(await appState.load()).toMatchObject({
        workspaceKinds: { enabledKindIds: ['markdownViewer', 'notes'], activeKindId: 'notes' },
      });
    });
  });

  describe('control wheel shortcut', () => {
    const CTRL_SHIFT_J = ['ctrl', 'shift', 'J'];

    it('a recorded shortcut takes effect at once and is saved', async () => {
      const { controller, snapshot, appState } = createViewer();
      await controller.start();

      await controller.execute({
        kind: 'setShortcut',
        commandId: 'toggleControlWheel',
        combination: CTRL_SHIFT_J,
      });
      await vi.advanceTimersByTimeAsync(STATE_SAVE_DELAY_MS);

      expect(snapshot().viewer.shortcutOverrides).toEqual({ toggleControlWheel: CTRL_SHIFT_J });
      expect(await appState.load()).toMatchObject({
        shortcutOverrides: { toggleControlWheel: CTRL_SHIFT_J },
      });
    });

    it('remove leaves no shortcut', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'removeShortcut', commandId: 'toggleControlWheel' });

      expect(snapshot().viewer.shortcutOverrides).toEqual({ toggleControlWheel: [] });
    });

    it('reset returns to Ctrl+Shift+Space', async () => {
      const { controller, snapshot, menu } = createViewer();
      await controller.start();
      await controller.execute({
        kind: 'setShortcut',
        commandId: 'toggleControlWheel',
        combination: CTRL_SHIFT_J,
      });

      await controller.execute({ kind: 'resetShortcut', commandId: 'toggleControlWheel' });

      expect(snapshot().viewer.shortcutOverrides).toEqual({});
      expect(menu.shownShortcuts?.toggleControlWheel).toBe('Ctrl+Shift+Space');
    });

    it('sends the effective shortcut text to the menu at start and after a change', async () => {
      const { controller, menu } = createViewer();
      await controller.start();
      const shownAtStart = menu.shownShortcuts;

      await controller.execute({
        kind: 'setShortcut',
        commandId: 'toggleControlWheel',
        combination: CTRL_SHIFT_J,
      });
      const shownAfterChange = menu.shownShortcuts;
      await controller.execute({ kind: 'removeShortcut', commandId: 'toggleControlWheel' });

      expect(shownAtStart).toMatchObject({ saveDocument: 'Ctrl+S', toggleControlWheel: 'Ctrl+Shift+Space' });
      expect(shownAfterChange).toMatchObject({ saveDocument: 'Ctrl+S', toggleControlWheel: 'Ctrl+Shift+J' });
      expect(menu.shownShortcuts).toMatchObject({ saveDocument: 'Ctrl+S', toggleControlWheel: '' });
    });

    it('the View menu item opens the wheel', async () => {
      const { controller, menu, snapshot } = createViewer();
      await controller.start();

      menu.choose('toggleControlWheel');

      await vi.waitFor(() => expect(snapshot().openDialog).toBe('controlWheel'));
    });

    it('the kinds that are on setting opens the wheel with the kind choices, and the wheel shortcut closes it', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();

      await controller.execute({ kind: 'showWorkspaceKindSettings' });
      const openedDialog = snapshot().openDialog;
      await controller.execute({ kind: 'toggleControlWheel' });

      expect(openedDialog).toBe('workspaceKindSettings');
      expect(snapshot().openDialog).toBeUndefined();
    });
  });

  describe('word goals', () => {
    it('sets a goal for the active document and leaves the document unchanged', async () => {
      const { controller, snapshot, documentFiles } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      await controller.execute({ kind: 'showWordGoal' });

      await controller.execute({ kind: 'setWordGoal', goal: 500 });

      const guideKey = InMemoryDocumentFiles.locationOf(GUIDE).canonicalKey;
      expect(snapshot().viewer.wordGoals).toEqual({ [guideKey]: 500 });
      expect(snapshot().openDialog).toBeUndefined();
      expect(documentFiles.textOf(GUIDE)).toBe('# Guide');
    });

    it('Clear All Data removes goals', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      await controller.execute({ kind: 'setWordGoal', goal: 500 });

      await controller.execute({ kind: 'clearAllData' });

      expect(snapshot().viewer.wordGoals).toEqual({});
    });
  });

  describe('snippets', () => {
    it('saves a snippet and inserts it in the editor, opening it when needed', async () => {
      const { controller, snapshot } = createViewer({ startupPaths: [GUIDE] });
      await controller.start();
      const snippet = { id: 'user.1', name: 'Sign-off', trigger: 'sig', body: 'Best' };

      await controller.execute({ kind: 'saveSnippet', snippet });
      await controller.execute({ kind: 'insertSnippet', snippetId: 'user.1' });

      expect(snapshot().viewer.snippetLibrary.snippets).toEqual([snippet]);
      expect(snapshot().isActiveDocumentEditing).toBe(true);
      expect(snapshot().editorRequest).toMatchObject({ kind: 'insertSnippet', body: 'Best' });
    });

    it('Clear All Data removes snippets', async () => {
      const { controller, snapshot } = createViewer();
      await controller.start();
      await controller.execute({
        kind: 'saveSnippet',
        snippet: { id: 'user.1', name: 'Sign-off', trigger: '', body: 'Best' },
      });

      await controller.execute({ kind: 'clearAllData' });

      expect(snapshot().viewer.snippetLibrary.snippets).toEqual([]);
    });
  });
});
