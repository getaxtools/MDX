import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryRemoteDocuments,
  InMemoryWorkspaceStore,
  RemoteCacheError,
  RemoteDocumentError,
  type DocumentLocation,
  type RemoteDocumentAnswer,
} from '@mdx/platform';
import { describe, expect, it, vi } from 'vitest';
import { ReadmeNotFoundError } from '../remote-documents/ReadmeNotFoundError';
import { ViewerSession } from './ViewerSession';

const PAGE_ADDRESS = 'https://github.com/o/r/blob/main/README.md';
const README_KEY = 'https://github.com/o/r/raw/main/README.md';
const GUIDE_KEY = 'https://docs.example.org/guide.md';
const NOTES_KEY = 'https://docs.example.org/notes.md';
const LOCAL_PATH = 'C:\\Docs\\Local.md';
const FETCHED_AT_MS = 5_000;
const REPOSITORY_HOME = 'https://github.com/owner/repo';
const HOME_README_KEY = 'https://github.com/owner/repo/raw/HEAD/README.md';
const HOME_LOWER_README_KEY = 'https://github.com/owner/repo/raw/HEAD/readme.md';

function fetched(text: string, finalAddress: string): Extract<RemoteDocumentAnswer, { outcome: 'fetched' }> {
  return {
    outcome: 'fetched',
    finalAddress,
    text,
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    etag: '"v1"',
    lastModified: 'Tue, 01 Dec 2026 10:00:00 GMT',
    fetchedAtMs: FETCHED_AT_MS,
  };
}

function createRemoteDocuments(): InMemoryRemoteDocuments {
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(README_KEY, fetched('# Readme', README_KEY));
  remoteDocuments.answers.set(GUIDE_KEY, fetched('# Guide', GUIDE_KEY));
  remoteDocuments.answers.set(NOTES_KEY, fetched('# Notes', NOTES_KEY));
  return remoteDocuments;
}

function createSession({
  appState = new InMemoryAppState(),
  remoteDocuments = createRemoteDocuments(),
}: { appState?: InMemoryAppState; remoteDocuments?: InMemoryRemoteDocuments } = {}) {
  const documentFiles = new InMemoryDocumentFiles({ [LOCAL_PATH]: '# Local' });
  const session = new ViewerSession({ documentFiles, appState, now: () => 1_000, remoteDocuments });
  return { session, documentFiles, appState, remoteDocuments };
}

function createSessionWithoutWebDocuments(appState: InMemoryAppState) {
  const documentFiles = new InMemoryDocumentFiles({ [LOCAL_PATH]: '# Local' });
  const session = new ViewerSession({ documentFiles, appState, now: () => 1_000 });
  return { session, documentFiles };
}

async function restartWithTwoWebTabs() {
  const first = createSession();
  await first.session.openWebDocument(GUIDE_KEY, 'open-guide');
  await first.session.openWebDocument(NOTES_KEY, 'open-notes');
  await first.session.save();
  first.remoteDocuments.requests.splice(0);
  return first;
}

function createWorkspaceSession(
  workspaceStore = new InMemoryWorkspaceStore(),
  remoteDocuments = createRemoteDocuments(),
) {
  const documentFiles = new InMemoryDocumentFiles({ [LOCAL_PATH]: '# Local' });
  let nextId = 0;
  let clockMs = 1_000;
  const session = new ViewerSession({
    documentFiles,
    appState: new InMemoryAppState(),
    workspaceStore,
    remoteDocuments,
    now: () => (clockMs += 1),
    createId: () => `workspace-${String((nextId += 1))}`,
  });
  return { session, workspaceStore, remoteDocuments };
}

/** The Default workspace shows the guide and a Handbook workspace the notes, both saved. */
async function twoWorkspacesWithWebTabs() {
  const first = createWorkspaceSession();
  await first.session.restore();
  await first.session.openWebDocument(GUIDE_KEY, 'open-guide');
  await first.session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });
  await first.session.openWebDocument(NOTES_KEY, 'open-notes');
  await first.session.save();
  first.remoteDocuments.requests.splice(0);
  return first;
}

/** Holds every offline copy read until it is released, as a slow disk would. */
function holdCopyReads(remoteDocuments: InMemoryRemoteDocuments) {
  const readCopy = remoteDocuments.openCachedCopy.bind(remoteDocuments);
  const releases: (() => void)[] = [];
  vi.spyOn(remoteDocuments, 'openCachedCopy').mockImplementation(async (documentKey) => {
    const settled = await readCopy(documentKey).then(
      (copy) => ({ copy }),
      (error: unknown) => ({ error }),
    );
    await new Promise<void>((release) => releases.push(release));
    if ('error' in settled) throw settled.error;
    return settled.copy;
  });
  return {
    count: () => releases.length,
    release: (index: number) => releases[index]?.(),
    releaseAll: () => {
      for (const release of releases) release();
    },
  };
}

/** Saved app state whose tabs show these locations, as an earlier save or another build may have left them. */
async function appStateWithTabs(locations: readonly DocumentLocation[]): Promise<InMemoryAppState> {
  const appState = new InMemoryAppState();
  await createSessionWithoutWebDocuments(appState).session.save();
  const saved = (await appState.load()) as Record<string, unknown>;
  const tabs = locations.map((location) => ({ location, isPinned: false, scrollRatio: 0 }));
  return new InMemoryAppState({ ...saved, tabs: { tabs } });
}

const tabKeysOf = (session: ViewerSession) =>
  session
    .currentState()
    .tabStrip.tabs()
    .map((tab) => tab.location.canonicalKey);

const recentKeysOf = (session: ViewerSession) =>
  session
    .currentState()
    .recentFiles.entries()
    .map((recentFile) => recentFile.location.canonicalKey);

const favouriteKeysOf = (session: ViewerSession) =>
  session
    .currentState()
    .favourites.favourites()
    .map((favourite) => favourite.location.canonicalKey);

describe('ViewerSession web documents', () => {
  it('page and raw forms are the same document', async () => {
    const { session, remoteDocuments } = createSession();
    await session.openWebDocument(PAGE_ADDRESS, 'open-page');

    await session.openWebDocument('https://GitHub.com/o/r/raw/main/README.md#usage', 'open-raw');

    expect(tabKeysOf(session)).toEqual([README_KEY]);
    expect(remoteDocuments.requests.map((request) => request.address)).toEqual([README_KEY]);
  });

  it('repository home with a readme: shows README.md from the default branch after one request', async () => {
    const { session, remoteDocuments } = createSession();
    remoteDocuments.answers.set(HOME_README_KEY, fetched('# Repo', HOME_README_KEY));

    const document = await session.openWebDocument(` ${REPOSITORY_HOME} `, 'open-home');

    expect(document.text).toBe('# Repo');
    expect(document.location).toEqual({
      canonicalKey: HOME_README_KEY,
      displayPath: HOME_README_KEY,
      fileName: 'README.md',
    });
    expect(remoteDocuments.requests.map((request) => request.address)).toEqual([HOME_README_KEY]);
    expect(tabKeysOf(session)).toEqual([HOME_README_KEY]);
    expect(recentKeysOf(session)).toEqual([HOME_README_KEY]);
  });

  it('repository home with a readme: falls back to readme.md when README.md is not found', async () => {
    const { session, remoteDocuments } = createSession();
    remoteDocuments.answers.set(HOME_LOWER_README_KEY, fetched('# lower', HOME_LOWER_README_KEY));

    const document = await session.openWebDocument(REPOSITORY_HOME, 'open-home');

    expect(document.location.canonicalKey).toBe(HOME_LOWER_README_KEY);
    expect(remoteDocuments.requests).toEqual([
      { requestId: 'open-home', address: HOME_README_KEY, openTabKeys: [] },
      { requestId: 'open-home', address: HOME_LOWER_README_KEY, openTabKeys: [] },
    ]);
    expect(tabKeysOf(session)).toEqual([HOME_LOWER_README_KEY]);
  });

  it('repository home with a readme: focuses the README tab already open without a request', async () => {
    const { session, remoteDocuments } = createSession();
    remoteDocuments.answers.set(HOME_README_KEY, fetched('# Repo', HOME_README_KEY));
    await session.openWebDocument(REPOSITORY_HOME, 'open-home');
    await session.openWebDocument(GUIDE_KEY, 'open-guide');
    remoteDocuments.requests.splice(0);

    await session.openWebDocument(REPOSITORY_HOME, 'open-home-again');

    expect(remoteDocuments.requests).toEqual([]);
    expect(session.currentState().tabStrip.activeTab()?.location.canonicalKey).toBe(HOME_README_KEY);
  });

  it('repository without a readme: says so after two requests and opens no tab', async () => {
    const { session, remoteDocuments } = createSession();

    const opening = session.openWebDocument(REPOSITORY_HOME, 'open-home');

    await expect(opening).rejects.toBeInstanceOf(ReadmeNotFoundError);
    expect(remoteDocuments.requests.map((request) => request.address)).toEqual([
      HOME_README_KEY,
      HOME_LOWER_README_KEY,
    ]);
    expect(tabKeysOf(session)).toEqual([]);
    expect(recentKeysOf(session)).toEqual([]);
  });

  it('repository without a readme: a failure other than not found keeps its own reason and stops', async () => {
    const { session, remoteDocuments } = createSession();
    remoteDocuments.answers.set(HOME_README_KEY, 'unreachable');

    const opening = session.openWebDocument(REPOSITORY_HOME, 'open-home');

    await expect(opening).rejects.toEqual(new RemoteDocumentError('unreachable'));
    expect(remoteDocuments.requests).toHaveLength(1);
  });

  it('cancelling a repository home stops both README requests', async () => {
    const { session, remoteDocuments } = createSession();
    remoteDocuments.isHeld = true;
    const opening = session.openWebDocument(REPOSITORY_HOME, 'open-home');
    await vi.waitFor(() => expect(remoteDocuments.requests).toHaveLength(1));

    await session.cancelWebDocumentFetch('open-home');

    await expect(opening).rejects.toEqual(new RemoteDocumentError('cancelled'));
    expect(remoteDocuments.requests).toHaveLength(1);
    expect(tabKeysOf(session)).toEqual([]);
  });

  it('cancelling a repository home between its README requests sends no second one', async () => {
    const { session, remoteDocuments } = createSession();
    const askWeb = remoteDocuments.fetch.bind(remoteDocuments);
    vi.spyOn(remoteDocuments, 'fetch').mockImplementation(async (request) => {
      await session.cancelWebDocumentFetch('open-home');
      return askWeb(request);
    });

    const opening = session.openWebDocument(REPOSITORY_HOME, 'open-home');

    await expect(opening).rejects.toEqual(new RemoteDocumentError('cancelled'));
    expect(remoteDocuments.requests).toHaveLength(1);
  });

  it('holds back the pictures of a freshly opened web document', async () => {
    const { session } = createSession();

    await session.openWebDocument(README_KEY, 'open-readme');

    expect(session.webDocumentStatus(README_KEY)).toMatchObject({ imagesAllowed: false });
  });

  it('loads the pictures of a web document without a prompt under always load', async () => {
    const { session, remoteDocuments } = createSession();
    session.updateViewSettings((viewSettings) => ({ ...viewSettings, remoteImages: 'always' }));

    await session.openWebDocument(README_KEY, 'open-readme');

    expect(session.webDocumentStatus(README_KEY)).toMatchObject({ imagesAllowed: true });
    expect(remoteDocuments.copies.get(README_KEY)?.imagesAllowed).toBe(true);
  });

  it('still holds back pictures under always load when the answer cannot be kept', async () => {
    const { session, remoteDocuments } = createSession();
    session.updateViewSettings((viewSettings) => ({ ...viewSettings, remoteImages: 'always' }));
    remoteDocuments.allowImages = () => Promise.reject(new RemoteCacheError('notStored'));

    await session.openWebDocument(README_KEY, 'open-readme');

    expect(session.webDocumentStatus(README_KEY)).toMatchObject({ imagesAllowed: false });
  });

  it('keeps one answer under always load however often the same document is opened', async () => {
    const { session, remoteDocuments } = createSession();
    session.updateViewSettings((viewSettings) => ({ ...viewSettings, remoteImages: 'always' }));
    const kept: string[] = [];
    const keepAnswer = remoteDocuments.allowImages.bind(remoteDocuments);
    remoteDocuments.allowImages = (canonicalKey) => {
      kept.push(canonicalKey);
      return keepAnswer(canonicalKey);
    };

    await session.openWebDocument(README_KEY, 'open-readme');
    await session.openWebDocument(README_KEY, 'open-readme-again');

    expect(kept).toEqual([README_KEY]);
  });

  it('remembers with the offline copy that a web document may show its pictures', async () => {
    const { session, appState, remoteDocuments } = createSession();
    await session.openWebDocument(README_KEY, 'open-readme');

    await session.allowWebDocumentImages(README_KEY);
    await session.save();

    expect(session.webDocumentStatus(README_KEY)).toMatchObject({ imagesAllowed: true });
    const restarted = createSession({ appState, remoteDocuments });
    await restarted.session.restore();
    expect(restarted.session.webDocumentStatus(README_KEY)).toMatchObject({ imagesAllowed: true });
  });

  it('opens a web document read-only in a tab named by its address, with its fetch time', async () => {
    const { session, remoteDocuments } = createSession();

    const document = await session.openWebDocument(PAGE_ADDRESS, 'open-page');

    expect(document.text).toBe('# Readme');
    expect(document.location).toEqual({
      canonicalKey: README_KEY,
      displayPath: PAGE_ADDRESS,
      fileName: 'README.md',
    });
    expect(session.webDocumentStatus(README_KEY)).toEqual({
      state: 'shown',
      fetchedAtMs: FETCHED_AT_MS,
      finalAddress: README_KEY,
      imagesAllowed: false,
    });
    expect(remoteDocuments.requests).toEqual([
      { requestId: 'open-page', address: README_KEY, openTabKeys: [] },
    ]);
    await expect(session.saveEditedDocument(README_KEY, '# Edited')).rejects.toThrow();
  });

  it('refuses an address that is not a web document without asking the web', async () => {
    const { session, remoteDocuments } = createSession();

    const opening = session.openWebDocument('http://docs.example.org/guide.md', 'open-plain');

    await expect(opening).rejects.toEqual(new RemoteDocumentError('invalidAddress'));
    expect(remoteDocuments.requests).toEqual([]);
    expect(tabKeysOf(session)).toEqual([]);
  });

  it('stops a fetch the user cancels and opens no tab, even when the answer comes after the cancel', async () => {
    const { session, remoteDocuments } = createSession();
    remoteDocuments.isHeld = true;
    const opening = session.openWebDocument(GUIDE_KEY, 'open-guide');

    await session.cancelWebDocumentFetch('open-guide');

    await expect(opening).rejects.toEqual(new RemoteDocumentError('cancelled'));
    expect(tabKeysOf(session)).toEqual([]);
    const cancelledLate = vi.spyOn(remoteDocuments, 'cancel').mockResolvedValue();
    remoteDocuments.isHeld = true;
    const lateOpening = session.openWebDocument(NOTES_KEY, 'open-notes');
    await session.cancelWebDocumentFetch('open-notes');
    remoteDocuments.release();
    await expect(lateOpening).rejects.toEqual(new RemoteDocumentError('cancelled'));
    expect(cancelledLate).toHaveBeenCalledWith('open-notes');
    expect(tabKeysOf(session)).toEqual([]);
  });

  it('lists the active web tab first and then pinned web tabs in the keys sent with a request', async () => {
    const { session, remoteDocuments } = createSession();
    await session.openDocument(LOCAL_PATH);
    await session.openWebDocument(GUIDE_KEY, 'open-guide');
    await session.openWebDocument(NOTES_KEY, 'open-notes');
    session.updateTabs((tabStrip) => tabStrip.pin(NOTES_KEY).activate(GUIDE_KEY));

    await session.openWebDocument(README_KEY, 'open-readme');

    expect(remoteDocuments.requests.at(-1)?.openTabKeys).toEqual([GUIDE_KEY, NOTES_KEY]);
  });

  it('restart with web tabs', async () => {
    const first = await restartWithTwoWebTabs();
    const second = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });

    await second.session.restore();
    const notes = await second.session.loadActiveDocument();
    second.session.updateTabs((tabStrip) => tabStrip.activate(GUIDE_KEY));
    const guide = await second.session.loadActiveDocument();

    expect([guide?.text, notes?.text]).toEqual(['# Guide', '# Notes']);
    expect(second.session.webDocumentStatus(GUIDE_KEY)).toMatchObject({ fetchedAtMs: FETCHED_AT_MS });
    expect(first.remoteDocuments.requests).toEqual([]);
    expect(first.remoteDocuments.openedCopyKeys).toEqual([GUIDE_KEY, NOTES_KEY]);
    expect(second.documentFiles.openedPaths).toEqual([]);
  });

  it('offline copy missing', async () => {
    const first = await restartWithTwoWebTabs();
    first.remoteDocuments.copies.delete(NOTES_KEY);
    const second = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });
    await second.session.restore();

    const showing = second.session.loadActiveDocument();

    await expect(showing).rejects.toEqual(new RemoteCacheError('notStored'));
    expect(second.session.webDocumentStatus(NOTES_KEY)).toEqual({
      state: 'missingCopy',
      failure: 'notStored',
    });
    expect(first.remoteDocuments.requests).toEqual([]);
  });

  it('fetches a missing offline copy again without validators once fetch again is chosen', async () => {
    const first = await restartWithTwoWebTabs();
    first.remoteDocuments.copies.delete(NOTES_KEY);
    const second = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });
    await second.session.restore();

    const document = await second.session.fetchWebDocumentAgain(NOTES_KEY, 'fetch-again');

    expect(document?.text).toBe('# Notes');
    expect(first.remoteDocuments.requests).toEqual([
      { requestId: 'fetch-again', address: NOTES_KEY, openTabKeys: [NOTES_KEY, GUIDE_KEY] },
    ]);
    expect(await second.session.loadActiveDocument()).toBe(document);
  });

  it('never reads, saves or watches a web tab as a local file', async () => {
    const { session, documentFiles } = createSession();
    await session.openWebDocument(GUIDE_KEY, 'open-guide');

    const savingAs = session.saveDocumentAs(GUIDE_KEY, '# Copy');
    await session.reloadDocuments([GUIDE_KEY]);
    await session.reopenWithEncoding(GUIDE_KEY, 'windows-1252');

    await expect(savingAs).rejects.toThrow();
    expect(documentFiles.openedPaths).toEqual([]);
    expect(recentKeysOf(session)).toEqual([GUIDE_KEY]);
  });

  it('forgets a web document once its tab closes', async () => {
    const { session } = createSession();
    await session.openWebDocument(GUIDE_KEY, 'open-guide');

    session.updateTabs((tabStrip) => tabStrip.close(GUIDE_KEY));

    expect(session.openedDocument(GUIDE_KEY)).toBeUndefined();
    expect(session.webDocumentStatus(GUIDE_KEY)).toBeUndefined();
  });

  it('restores web tabs without a web service as not stored and reads no local file', async () => {
    const first = await restartWithTwoWebTabs();
    const withoutService = createSessionWithoutWebDocuments(first.appState);

    const outcome = await withoutService.session.restore();
    const showing = withoutService.session.loadActiveDocument();

    expect(outcome.wasReset).toBe(false);
    expect(tabKeysOf(withoutService.session)).toEqual([GUIDE_KEY, NOTES_KEY]);
    await expect(showing).rejects.toEqual(new RemoteCacheError('notStored'));
    expect(withoutService.documentFiles.openedPaths).toEqual([]);
  });

  it('shows an offline copy that cannot be read as storage unavailable', async () => {
    const first = await restartWithTwoWebTabs();
    vi.spyOn(first.remoteDocuments, 'openCachedCopy').mockRejectedValue(new Error('disk failed'));
    const second = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });
    await second.session.restore();

    const showing = second.session.loadActiveDocument();

    await expect(showing).rejects.toEqual(new RemoteCacheError('storageUnavailable'));
    expect(second.session.webDocumentStatus(NOTES_KEY)).toEqual({
      state: 'missingCopy',
      failure: 'storageUnavailable',
    });
  });

  it('a failed fetch again keeps the tab showing its missing copy', async () => {
    const first = await restartWithTwoWebTabs();
    first.remoteDocuments.copies.delete(NOTES_KEY);
    first.remoteDocuments.answers.set(NOTES_KEY, 'unreachable');
    const second = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });
    await second.session.restore();

    const fetchingAgain = second.session.fetchWebDocumentAgain(NOTES_KEY, 'fetch-again');

    await expect(fetchingAgain).rejects.toEqual(new RemoteDocumentError('unreachable'));
    expect(tabKeysOf(second.session)).toEqual([GUIDE_KEY, NOTES_KEY]);
    expect(second.session.webDocumentStatus(NOTES_KEY)).toEqual({
      state: 'missingCopy',
      failure: 'notStored',
    });
  });

  it('no changes', async () => {
    const { session, remoteDocuments } = createSession();
    const shown = await session.openWebDocument(GUIDE_KEY, 'open-guide');
    remoteDocuments.answers.set(GUIDE_KEY, { outcome: 'notModified', etag: '"v1"' });

    const refreshed = await session.refreshWebDocument(GUIDE_KEY, 'refresh-guide');

    expect(refreshed).toEqual({ outcome: 'notModified', fetchedAtMs: FETCHED_AT_MS });
    expect(remoteDocuments.requests.at(-1)).toEqual({
      requestId: 'refresh-guide',
      address: GUIDE_KEY,
      etag: '"v1"',
      lastModified: 'Tue, 01 Dec 2026 10:00:00 GMT',
      openTabKeys: [GUIDE_KEY],
    });
    expect(await session.loadActiveDocument()).toBe(shown);
  });

  it('changed document', async () => {
    const { session, remoteDocuments } = createSession();
    await session.openWebDocument(GUIDE_KEY, 'open-guide');
    session.updateTabs((tabStrip) => tabStrip.updateScrollRatio(GUIDE_KEY, 0.5));
    remoteDocuments.answers.set(GUIDE_KEY, { ...fetched('# Guide v2', GUIDE_KEY), fetchedAtMs: 9_000 });

    const refreshed = await session.refreshWebDocument(GUIDE_KEY, 'refresh-guide');

    expect(refreshed).toMatchObject({ outcome: 'changed', document: { text: '# Guide v2' } });
    expect(await session.loadActiveDocument()).toMatchObject({ text: '# Guide v2' });
    expect(session.webDocumentStatus(GUIDE_KEY)).toMatchObject({ fetchedAtMs: 9_000 });
    expect(session.currentState().tabStrip.tabs()[0]?.scrollRatio).toBe(0.5);
  });

  it("keeps the reader's answer about pictures when a refresh brings a changed document", async () => {
    const { session, remoteDocuments } = createSession();
    await session.openWebDocument(GUIDE_KEY, 'open-guide');
    await session.allowWebDocumentImages(GUIDE_KEY);
    remoteDocuments.answers.set(GUIDE_KEY, { ...fetched('# Guide v2', GUIDE_KEY), fetchedAtMs: 9_000 });

    await session.refreshWebDocument(GUIDE_KEY, 'refresh-guide');

    expect(session.webDocumentStatus(GUIDE_KEY)).toMatchObject({ imagesAllowed: true });
    expect(remoteDocuments.copies.get(GUIDE_KEY)?.imagesAllowed).toBe(true);
  });

  it('refreshes a web tab whose offline copy is missing with a plain fetch', async () => {
    const first = await restartWithTwoWebTabs();
    first.remoteDocuments.copies.delete(NOTES_KEY);
    const second = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });
    await second.session.restore();

    const refreshed = await second.session.refreshWebDocument(NOTES_KEY, 'refresh-notes');

    expect(refreshed).toMatchObject({ outcome: 'changed', document: { text: '# Notes' } });
    expect(first.remoteDocuments.requests).toEqual([
      { requestId: 'refresh-notes', address: NOTES_KEY, openTabKeys: [NOTES_KEY, GUIDE_KEY] },
    ]);
  });

  it('saves a copy of a web tab where the user chose and nothing for any other tab', async () => {
    const { session, remoteDocuments } = createSession();
    await session.openDocument(LOCAL_PATH);
    await session.openWebDocument(GUIDE_KEY, 'open-guide');

    const savedPath = await session.saveWebDocumentCopy(GUIDE_KEY);
    const localSave = await session.saveWebDocumentCopy(tabKeysOf(session)[0] ?? '');

    expect(savedPath).toBe(remoteDocuments.copyDestination);
    expect(localSave).toBeUndefined();
    expect(remoteDocuments.savedCopies).toEqual([
      { documentKey: GUIDE_KEY, path: remoteDocuments.copyDestination, text: '# Guide' },
    ]);
  });

  it('refuses to save a copy once another window stored a different version', async () => {
    const first = createSession();
    await first.session.openWebDocument(GUIDE_KEY, 'open-guide');
    const other = createSession({ remoteDocuments: first.remoteDocuments });
    first.remoteDocuments.answers.set(GUIDE_KEY, { ...fetched('# Guide v2', GUIDE_KEY), fetchedAtMs: 9_000 });
    await other.session.openWebDocument(GUIDE_KEY, 'open-guide-elsewhere');

    const saving = first.session.saveWebDocumentCopy(GUIDE_KEY);

    await expect(saving).rejects.toEqual(new RemoteCacheError('otherVersionStored'));
    expect(first.remoteDocuments.savedCopies).toEqual([]);
  });

  it('refuses to save a copy of a web tab whose offline copy is missing', async () => {
    const first = await restartWithTwoWebTabs();
    first.remoteDocuments.copies.delete(NOTES_KEY);
    const second = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });
    await second.session.restore();
    await second.session.loadActiveDocument().catch(() => undefined);

    const saving = second.session.saveWebDocumentCopy(NOTES_KEY);

    await expect(saving).rejects.toEqual(new RemoteCacheError('notStored'));
    expect(first.remoteDocuments.savedCopies).toEqual([]);
  });

  it('restores a web tab from its key and drops one whose key is not a web key in its own form', async () => {
    const appState = await appStateWithTabs([
      { canonicalKey: `${GUIDE_KEY}#usage`, displayPath: GUIDE_KEY, fileName: 'guide.md' },
      {
        canonicalKey: 'https://docs.example.org/a/../guide.md',
        displayPath: GUIDE_KEY,
        fileName: 'guide.md',
      },
      { canonicalKey: NOTES_KEY, displayPath: LOCAL_PATH, fileName: 'Local.md' },
      { canonicalKey: README_KEY, displayPath: PAGE_ADDRESS, fileName: 'Other.md' },
    ]);
    const { session } = createSession({ appState });

    await session.restore();

    expect(
      session
        .currentState()
        .tabStrip.tabs()
        .map((tab) => tab.location),
    ).toEqual([
      { canonicalKey: NOTES_KEY, displayPath: NOTES_KEY, fileName: 'notes.md' },
      { canonicalKey: README_KEY, displayPath: PAGE_ADDRESS, fileName: 'README.md' },
    ]);
  });

  it('a late offline copy read keeps the document fetched meanwhile', async () => {
    const first = await restartWithTwoWebTabs();
    first.remoteDocuments.copies.delete(NOTES_KEY);
    const reads = holdCopyReads(first.remoteDocuments);
    const second = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });
    const restoring = second.session.restore();
    await vi.waitFor(() => expect(reads.count()).toBe(2));

    const fetchedAgain = await second.session.fetchWebDocumentAgain(NOTES_KEY, 'fetch-again');
    reads.releaseAll();
    await restoring;

    expect(second.session.webDocumentStatus(NOTES_KEY)).toMatchObject({ state: 'shown' });
    expect(await second.session.loadActiveDocument()).toBe(fetchedAgain);
  });

  it('a fetch that finishes after clear all data adds no tab and changes nothing', async () => {
    const { session, remoteDocuments } = createSession();
    remoteDocuments.isHeld = true;
    const opening = session.openWebDocument(GUIDE_KEY, 'open-guide');
    session.clearAllData();
    const published = vi.fn();
    session.subscribe(published);

    remoteDocuments.release();

    await expect(opening).rejects.toEqual(new RemoteDocumentError('cancelled'));
    expect(tabKeysOf(session)).toEqual([]);
    expect(published).not.toHaveBeenCalled();
  });

  it('saving while offline copies are read on a restart keeps the restored tabs', async () => {
    const first = await restartWithTwoWebTabs();
    const reads = holdCopyReads(first.remoteDocuments);
    const second = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });
    const restoring = second.session.restore();
    await vi.waitFor(() => expect(reads.count()).toBe(2));

    await second.session.save();
    reads.releaseAll();
    await restoring;

    const third = createSessionWithoutWebDocuments(first.appState);
    await third.session.restore();
    expect(tabKeysOf(third.session)).toEqual([GUIDE_KEY, NOTES_KEY]);
  });
});

describe('ViewerSession web documents in workspaces', () => {
  it('workspace switch shows offline copies without fetching', async () => {
    const { session, remoteDocuments } = await twoWorkspacesWithWebTabs();

    await session.switchWorkspace('default');

    expect(tabKeysOf(session)).toEqual([GUIDE_KEY]);
    expect(await session.loadActiveDocument()).toMatchObject({ text: '# Guide' });
    expect(session.webDocumentStatus(GUIDE_KEY)).toMatchObject({
      state: 'shown',
      fetchedAtMs: FETCHED_AT_MS,
    });
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('web tabs persist through the workspace store', async () => {
    const { workspaceStore, remoteDocuments } = await twoWorkspacesWithWebTabs();
    const restarted = createWorkspaceSession(workspaceStore, remoteDocuments);

    await restarted.session.restore();
    const handbookTabs = tabKeysOf(restarted.session);
    await restarted.session.switchWorkspace('default');

    expect(handbookTabs).toEqual([NOTES_KEY]);
    expect(tabKeysOf(restarted.session)).toEqual([GUIDE_KEY]);
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('saving while offline copies are read on a workspace switch writes each workspace its own tabs', async () => {
    const { session, workspaceStore, remoteDocuments } = await twoWorkspacesWithWebTabs();
    const reads = holdCopyReads(remoteDocuments);
    const switching = session.switchWorkspace('default');
    await vi.waitFor(() => expect(reads.count()).toBe(1));

    await session.save();
    reads.releaseAll();
    await switching;

    const restarted = createWorkspaceSession(workspaceStore);
    await restarted.session.restore('workspace-1');
    const handbookTabs = tabKeysOf(restarted.session);
    await restarted.session.switchWorkspace('default');
    expect(handbookTabs).toEqual([NOTES_KEY]);
    expect(tabKeysOf(restarted.session)).toEqual([GUIDE_KEY]);
  });

  it('the later of two quick workspace switches is the one shown', async () => {
    const { session, remoteDocuments } = await twoWorkspacesWithWebTabs();
    const reads = holdCopyReads(remoteDocuments);

    const toDefault = session.switchWorkspace('default');
    const toHandbook = session.switchWorkspace('workspace-1');
    await vi.waitFor(() => expect(reads.count()).toBe(2));
    reads.release(1);
    reads.release(0);
    await Promise.all([toDefault, toHandbook]);

    expect(session.shownWorkspace()?.id).toBe('workspace-1');
    expect(tabKeysOf(session)).toEqual([NOTES_KEY]);
    expect(session.webDocumentStatus(NOTES_KEY)).toMatchObject({ state: 'shown' });
    expect(session.webDocumentStatus(GUIDE_KEY)).toBeUndefined();
  });

  it('a fetch that finishes after a workspace switch adds no tab and changes nothing', async () => {
    const { session, remoteDocuments } = createWorkspaceSession();
    await session.restore();
    remoteDocuments.isHeld = true;
    const opening = session.openWebDocument(GUIDE_KEY, 'open-guide');
    await session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });
    const published = vi.fn();
    session.subscribe(published);

    remoteDocuments.release();

    await expect(opening).rejects.toEqual(new RemoteDocumentError('cancelled'));
    expect(tabKeysOf(session)).toEqual([]);
    expect(published).not.toHaveBeenCalled();
  });
});

/** Saved app state whose recent files and favourites hold these entries, as an earlier save or a hand edit may have left them. */
async function appStateWithLists(lists: {
  recentFiles: readonly DocumentLocation[];
  favourites: readonly { location: DocumentLocation; kind: string }[];
}): Promise<InMemoryAppState> {
  const appState = new InMemoryAppState();
  await createSessionWithoutWebDocuments(appState).session.save();
  const saved = (await appState.load()) as Record<string, unknown>;
  const recentFiles = lists.recentFiles.map((location) => ({ location, isPinned: false, lastOpenedAtMs: 1 }));
  return new InMemoryAppState({ ...saved, recentFiles, favourites: lists.favourites });
}

describe('ViewerSession web documents in recent and favourite lists', () => {
  it('recent web document', async () => {
    const { session, documentFiles, remoteDocuments } = createSession();
    const checking = vi.spyOn(documentFiles, 'checkPathStatuses');

    await session.openWebDocument(PAGE_ADDRESS, 'open-readme');
    const statuses = await session.checkPathStatuses(
      session
        .currentState()
        .recentFiles.entries()
        .map((recentFile) => recentFile.location),
    );

    expect(session.currentState().recentFiles.entries()).toEqual([
      {
        location: { canonicalKey: README_KEY, displayPath: PAGE_ADDRESS, fileName: 'README.md' },
        isPinned: false,
        lastOpenedAtMs: 1_000,
      },
    ]);
    expect(statuses.size).toBe(0);
    expect(checking).not.toHaveBeenCalled();
    expect(remoteDocuments.requests).toHaveLength(1);
  });

  it('asks for the path status of local entries only', async () => {
    const { session, documentFiles } = createSession();
    await session.openDocument(LOCAL_PATH);
    await session.openWebDocument(GUIDE_KEY, 'open-guide');
    const checking = vi.spyOn(documentFiles, 'checkPathStatuses');

    const statuses = await session.checkPathStatuses(
      session
        .currentState()
        .recentFiles.entries()
        .map((recentFile) => recentFile.location),
    );

    expect([...statuses.keys()]).toEqual([recentKeysOf(session)[1]]);
    expect(checking.mock.calls[0]?.[0].map((location) => location.displayPath)).toEqual([LOCAL_PATH]);
  });

  it('pins, removes and relocates a web entry in recent files', async () => {
    const { session } = createSession();
    await session.openWebDocument(GUIDE_KEY, 'open-guide');
    await session.openWebDocument(NOTES_KEY, 'open-notes');
    const moved = { canonicalKey: README_KEY, displayPath: PAGE_ADDRESS, fileName: 'README.md' };

    session.updateRecentFiles((recentFiles) => recentFiles.pin(GUIDE_KEY));
    session.updateRecentFiles((recentFiles) => recentFiles.relocate(GUIDE_KEY, moved));
    session.updateRecentFiles((recentFiles) => recentFiles.remove(NOTES_KEY));

    expect(session.currentState().recentFiles.entries()).toEqual([
      { location: moved, isPinned: true, lastOpenedAtMs: 1_000 },
    ]);
  });

  it('adds, relocates and removes a web favourite', async () => {
    const { session } = createSession();
    const opened = await session.openWebDocument(GUIDE_KEY, 'open-guide');
    const moved = { canonicalKey: README_KEY, displayPath: PAGE_ADDRESS, fileName: 'README.md' };

    session.updateFavourites((favourites) => favourites.toggle(opened.location, 'file'));
    session.updateFavourites((favourites) => favourites.relocate(GUIDE_KEY, moved));
    const relocated = session.currentState().favourites.favourites();
    session.updateFavourites((favourites) => favourites.remove(README_KEY));

    expect(relocated).toMatchObject([{ location: moved, kind: 'file' }]);
    expect(favouriteKeysOf(session)).toEqual([]);
  });

  it('keeps pinned web entries and web favourites across a restart without a request', async () => {
    const first = createSession();
    const opened = await first.session.openWebDocument(PAGE_ADDRESS, 'open-readme');
    first.session.updateRecentFiles((recentFiles) => recentFiles.pin(README_KEY));
    first.session.updateFavourites((favourites) => favourites.toggle(opened.location, 'file'));
    first.session.updateTabs((tabStrip) => tabStrip.close(README_KEY));
    await first.session.save();
    first.remoteDocuments.requests.splice(0);

    const restarted = createSession({ appState: first.appState, remoteDocuments: first.remoteDocuments });
    await restarted.session.restore();

    expect(restarted.session.currentState().recentFiles.entries()).toEqual(
      first.session.currentState().recentFiles.entries(),
    );
    expect(restarted.session.currentState().favourites.favourites()).toEqual(
      first.session.currentState().favourites.favourites(),
    );
    expect(restarted.remoteDocuments.requests).toEqual([]);
  });

  it('restores saved web entries from their key and drops those whose key is not a web key in its own form', async () => {
    const hostile = { canonicalKey: NOTES_KEY, displayPath: LOCAL_PATH, fileName: 'Local.md' };
    const notCanonical = { canonicalKey: `${GUIDE_KEY}#usage`, displayPath: GUIDE_KEY, fileName: 'guide.md' };
    const local = { canonicalKey: 'c:\\docs\\local.md', displayPath: LOCAL_PATH, fileName: 'Local.md' };
    const appState = await appStateWithLists({
      recentFiles: [hostile, notCanonical, local],
      favourites: [
        { location: hostile, kind: 'file' },
        { location: notCanonical, kind: 'file' },
        {
          location: { canonicalKey: GUIDE_KEY, displayPath: GUIDE_KEY, fileName: 'guide.md' },
          kind: 'folder',
        },
        { location: local, kind: 'file' },
      ],
    });
    const { session } = createSession({ appState });

    await session.restore();

    const rebuilt = { canonicalKey: NOTES_KEY, displayPath: NOTES_KEY, fileName: 'notes.md' };
    expect(
      session
        .currentState()
        .recentFiles.entries()
        .map((entry) => entry.location),
    ).toEqual([rebuilt, local]);
    expect(
      session
        .currentState()
        .favourites.favourites()
        .map((favourite) => favourite.location),
    ).toEqual([rebuilt, local]);
  });

  it('opening a closed recent web document fetches it into a tab and keeps it first in recent files', async () => {
    const { session, remoteDocuments } = createSession();
    await session.openWebDocument(GUIDE_KEY, 'open-guide');
    await session.openDocument(LOCAL_PATH);
    session.updateTabs((tabStrip) => tabStrip.close(GUIDE_KEY));

    await session.openWebDocument(GUIDE_KEY, 'reopen-guide');

    expect(tabKeysOf(session)).toEqual([recentKeysOf(session)[1], GUIDE_KEY]);
    expect(recentKeysOf(session)[0]).toBe(GUIDE_KEY);
    expect(remoteDocuments.requests).toHaveLength(2);
  });
});

describe('ViewerSession web entries in workspace lists', () => {
  it('keeps a web entry in the recent files of the workspace it was opened in', async () => {
    const { workspaceStore, remoteDocuments } = await twoWorkspacesWithWebTabs();
    const restarted = createWorkspaceSession(workspaceStore, remoteDocuments);

    await restarted.session.restore();
    const handbookRecent = recentKeysOf(restarted.session);
    await restarted.session.switchWorkspace('default');

    expect(handbookRecent).toEqual([NOTES_KEY]);
    expect(recentKeysOf(restarted.session)).toEqual([GUIDE_KEY]);
    expect(remoteDocuments.requests).toEqual([]);
  });
});
