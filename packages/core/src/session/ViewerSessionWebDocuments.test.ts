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
import { ViewerSession } from './ViewerSession';

const PAGE_ADDRESS = 'https://github.com/o/r/blob/main/README.md';
const README_KEY = 'https://github.com/o/r/raw/main/README.md';
const GUIDE_KEY = 'https://docs.example.org/guide.md';
const NOTES_KEY = 'https://docs.example.org/notes.md';
const LOCAL_PATH = 'C:\\Docs\\Local.md';
const FETCHED_AT_MS = 5_000;

function fetched(text: string, finalAddress: string): RemoteDocumentAnswer {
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

describe('ViewerSession web documents', () => {
  it('page and raw forms are the same document', async () => {
    const { session, remoteDocuments } = createSession();
    await session.openWebDocument(PAGE_ADDRESS, 'open-page');

    await session.openWebDocument('https://GitHub.com/o/r/raw/main/README.md#usage', 'open-raw');

    expect(tabKeysOf(session)).toEqual([README_KEY]);
    expect(remoteDocuments.requests.map((request) => request.address)).toEqual([README_KEY]);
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
    expect(session.currentState().recentFiles.has(GUIDE_KEY)).toBe(false);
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
