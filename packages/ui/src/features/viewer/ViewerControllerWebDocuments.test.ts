import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDesktopShell,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
  InMemoryRemoteDocuments,
  RemoteDocumentError,
  viewLocation,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from './ViewerController';

const GUIDE_KEY = 'https://docs.example.org/guide.md';

/** A viewer restarted with one web tab whose offline copy links a picture and a document beside it. */
async function viewerOfWebTab() {
  const appState = new InMemoryAppState();
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(GUIDE_KEY, {
    outcome: 'fetched',
    finalAddress: GUIDE_KEY,
    text: '# Guide\n\n![Diagram](images/diagram.png)\n\n[Other](other.md)\n',
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  });
  const newSession = () => new ViewerSession({ documentFiles, appState, now: () => 0, remoteDocuments });
  const documentFiles = new InMemoryDocumentFiles({});
  const first = newSession();
  await first.openWebDocument(GUIDE_KEY, 'open-guide');
  await first.save();
  const links = new InMemoryDocumentLinks();
  const imageUrl = vi.fn((documentPath: string, source: string) => `image://${documentPath}/${source}`);
  const controller = new ViewerController({
    session: newSession(),
    requests: new InMemoryDocumentRequests([]),
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    resources: { imageUrl },
    links,
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  return { controller, links, documentFiles, imageUrl, html: () => latest?.activeDocument?.html ?? '' };
}

/** A viewer restarted after the guide was opened, kept in recent files and favourites, and its tab closed. */
async function viewerWithClosedWebEntry({ isFavourite = false } = {}) {
  const appState = new InMemoryAppState();
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(GUIDE_KEY, {
    outcome: 'fetched',
    finalAddress: GUIDE_KEY,
    text: '# Guide',
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  });
  const documentFiles = new InMemoryDocumentFiles({});
  const newSession = () => new ViewerSession({ documentFiles, appState, now: () => 0, remoteDocuments });
  const first = newSession();
  const opened = await first.openWebDocument(GUIDE_KEY, 'open-guide');
  if (isFavourite) first.updateFavourites((favourites) => favourites.toggle(opened.location, 'file'));
  first.updateTabs((tabStrip) => tabStrip.close(GUIDE_KEY));
  await first.save();
  remoteDocuments.requests.splice(0);
  const session = newSession();
  const requests = new InMemoryDocumentRequests([]);
  const desktopShell = new InMemoryDesktopShell();
  const controller = new ViewerController({
    session,
    requests,
    desktopShell,
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  return {
    controller,
    session,
    documentFiles,
    remoteDocuments,
    requests,
    desktopShell,
    notice: () => latest?.notice,
  };
}

function onlyEntryOf<Entry>(entries: readonly Entry[]): Entry {
  const [entry] = entries;
  if (entry === undefined || entries.length !== 1) throw new Error('expected exactly one entry');
  return entry;
}

const activeKeyOf = (session: ViewerSession) =>
  session.currentState().tabStrip.activeTab()?.location.canonicalKey;

describe('ViewerController web documents', () => {
  it('a relative image in a web document resolves to nothing local', async () => {
    const { html, imageUrl } = await viewerOfWebTab();

    await vi.waitFor(() => expect(html()).toContain('Guide'));

    expect(imageUrl).not.toHaveBeenCalled();
    expect(html()).not.toContain('image://');
  });

  it('a relative link in a web document opens nothing local', async () => {
    const { controller, links, documentFiles, html } = await viewerOfWebTab();
    await vi.waitFor(() => expect(html()).toContain('Guide'));
    const resolving = vi.spyOn(links, 'resolveDocumentLink');
    const inspecting = vi.spyOn(links, 'inspectDocumentLink');

    await controller.openLink({ kind: 'document', href: 'other.md' });

    expect(resolving).not.toHaveBeenCalled();
    expect(inspecting).not.toHaveBeenCalled();
    expect(documentFiles.openedPaths).toEqual([]);
  });

  it('opening a recent web document shows its tab and reads no local file', async () => {
    const { controller, session, documentFiles, remoteDocuments } = await viewerWithClosedWebEntry();
    const recentFile = onlyEntryOf(session.currentState().recentFiles.entries());

    await controller.openRecentFile(recentFile);

    expect(activeKeyOf(session)).toBe(GUIDE_KEY);
    expect(remoteDocuments.requests).toHaveLength(1);
    expect(documentFiles.openedPaths).toEqual([]);
  });

  it('opening a favourite web document shows its tab and reads no local file', async () => {
    const { controller, session, documentFiles } = await viewerWithClosedWebEntry({ isFavourite: true });
    const favourite = onlyEntryOf(session.currentState().favourites.favourites());

    await controller.openFavourite(favourite);

    expect(activeKeyOf(session)).toBe(GUIDE_KEY);
    expect(documentFiles.openedPaths).toEqual([]);
  });

  it('opening a recent web document whose tab is open focuses it without a request', async () => {
    const { controller, session, remoteDocuments } = await viewerWithClosedWebEntry();
    const recentFile = onlyEntryOf(session.currentState().recentFiles.entries());
    await controller.openRecentFile(recentFile);
    session.openView(viewLocation('settings', 'Settings'));

    await controller.openRecentFile(recentFile);

    expect(activeKeyOf(session)).toBe(GUIDE_KEY);
    expect(remoteDocuments.requests).toHaveLength(1);
  });

  it('checks no path status for web entries in the lists', async () => {
    const documentFiles = vi.spyOn(InMemoryDocumentFiles.prototype, 'checkPathStatuses');

    await viewerWithClosedWebEntry({ isFavourite: true });

    const checkedKeys = documentFiles.mock.calls.flatMap(([locations]) =>
      locations.map((location) => location.canonicalKey),
    );
    expect(checkedKeys).not.toContain(GUIDE_KEY);
    documentFiles.mockRestore();
  });

  it('locating a recent web entry asks for no file', async () => {
    const { controller, requests } = await viewerWithClosedWebEntry();
    const picking = vi.spyOn(requests, 'pickDocuments');

    await controller.execute({ kind: 'locateRecentFile', canonicalKey: GUIDE_KEY });

    expect(picking).not.toHaveBeenCalled();
  });

  it('a recent web document whose opening was cancelled shows no notice', async () => {
    const { controller, session, notice } = await viewerWithClosedWebEntry();
    vi.spyOn(session, 'openWebDocument').mockRejectedValue(new RemoteDocumentError('cancelled'));

    await controller.openRecentFile(onlyEntryOf(session.currentState().recentFiles.entries()));

    expect(notice()).toBeUndefined();
  });

  it('copies and reveals no web address as a path', async () => {
    const { controller, desktopShell } = await viewerWithClosedWebEntry();

    await controller.execute({ kind: 'copyPath', path: GUIDE_KEY });
    await controller.execute({ kind: 'revealInFileManager', path: GUIDE_KEY });

    expect(desktopShell.clipboardText).toBe('');
    expect(desktopShell.revealedPaths).toEqual([]);
  });

  it('adds the active web tab to favourites', async () => {
    const { controller, session } = await viewerWithClosedWebEntry();
    const recentFile = onlyEntryOf(session.currentState().recentFiles.entries());
    await controller.openRecentFile(recentFile);

    await controller.execute({ kind: 'toggleFavourite' });

    expect(session.currentState().favourites.favourites()).toMatchObject([
      { location: { canonicalKey: GUIDE_KEY }, kind: 'file' },
    ]);
  });
});
