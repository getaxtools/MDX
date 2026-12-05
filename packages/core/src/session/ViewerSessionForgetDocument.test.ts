import {
  DocumentOpenError,
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryWorkspaceStore,
} from '@mdx/platform';
import { describe, expect, it, vi } from 'vitest';
import { ViewerSession } from './ViewerSession';

const GUIDE = 'C:\\Docs\\Guide.md';
const BANK = 'C:\\Docs\\Bank.md';
const BANK_KEY = BANK.toLowerCase();

async function startSession() {
  const workspaceStore = new InMemoryWorkspaceStore();
  const appState = new InMemoryAppState();
  let nextId = 0;
  const documentFiles = new InMemoryDocumentFiles({ [GUIDE]: '# Guide', [BANK]: '# Bank' });
  const session = new ViewerSession({
    documentFiles,
    appState,
    workspaceStore,
    now: () => 1_000,
    createId: () => `workspace-${String((nextId += 1))}`,
  });
  await session.restore();
  return { session, workspaceStore, appState, documentFiles };
}

async function openAsFavourite(session: ViewerSession, path: string) {
  const { location } = await session.openDocument(path);
  session.updateFavourites((favourites) => favourites.add(location, 'file'));
}

const listedKeysOf = (session: ViewerSession) => {
  const { tabStrip, recentFiles, favourites } = session.currentState();
  return {
    tabs: tabStrip.tabs().map((tab) => tab.location.canonicalKey),
    recentFiles: recentFiles.entries().map((entry) => entry.location.canonicalKey),
    isFavourite: favourites.isFavourite(BANK_KEY),
  };
};

describe('ViewerSession documents that move away', () => {
  it('does not open a document while it is held closed', async () => {
    const { session } = await startSession();
    const release = session.holdDocumentClosed(BANK_KEY);

    const refusal = await session.openDocument(BANK).catch((error: unknown) => error);
    release();

    expect(refusal).toBeInstanceOf(DocumentOpenError);
    expect((refusal as DocumentOpenError).failure).toBe('beingMoved');
    expect(listedKeysOf(session)).toEqual({ tabs: [], recentFiles: [], isFavourite: false });
  });

  it('opens other documents while one is held closed, and that one once it is released', async () => {
    const { session } = await startSession();
    const release = session.holdDocumentClosed(BANK_KEY);

    await session.openDocument(GUIDE);
    release();
    await session.openDocument(BANK);

    expect(listedKeysOf(session).tabs).toEqual([GUIDE.toLowerCase(), BANK_KEY]);
  });

  it('refuses an open that was still reading when the document was held closed', async () => {
    const { session } = await startSession();

    const opening = session.openDocument(BANK).catch((error: unknown) => error);
    session.holdDocumentClosed(BANK_KEY);

    expect(await opening).toBeInstanceOf(DocumentOpenError);
    expect(listedKeysOf(session).tabs).toEqual([]);
  });

  it('forgets a document in the shown workspace, including its closed tab', async () => {
    const { session } = await startSession();
    await openAsFavourite(session, BANK);

    await session.forgetDocument(BANK_KEY);
    session.updateTabs((tabStrip) => tabStrip.reopenLastClosed());

    expect(listedKeysOf(session)).toEqual({ tabs: [], recentFiles: [], isFavourite: false });
  });

  it('forgets a document in the lists and tabs of every other workspace', async () => {
    const { session } = await startSession();
    await openAsFavourite(session, BANK);
    await session.openDocument(GUIDE);
    await session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });

    await session.forgetDocument(BANK_KEY);
    await session.switchWorkspace('default');

    expect(listedKeysOf(session)).toEqual({
      tabs: [GUIDE.toLowerCase()],
      recentFiles: [GUIDE.toLowerCase()],
      isFavourite: false,
    });
  });

  it('drops a forgotten document from the state file earlier versions read', async () => {
    const { session, appState } = await startSession();
    await openAsFavourite(session, BANK);
    await session.save();
    await session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });

    await session.forgetDocument(BANK_KEY);

    expect(JSON.stringify(await appState.load())).not.toMatch(/bank/i);
  });

  it('writes nothing into a workspace that never listed the forgotten document', async () => {
    const { session, workspaceStore } = await startSession();
    await session.openDocument(GUIDE);
    await session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });
    const savedList = vi.spyOn(workspaceStore, 'saveList');
    const savedSession = vi.spyOn(workspaceStore, 'saveWindowSession');

    await session.forgetDocument(BANK_KEY);

    expect(savedList).not.toHaveBeenCalled();
    expect(savedSession).not.toHaveBeenCalled();
  });

  it('clears the other workspaces even when one of them cannot be saved, and reports the failure', async () => {
    const { session, workspaceStore } = await startSession();
    await openAsFavourite(session, BANK);
    await session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });
    await openAsFavourite(session, BANK);
    await session.createWorkspace({ name: 'Archive', kindId: 'markdownViewer' });
    const saveList = workspaceStore.saveList.bind(workspaceStore);
    vi.spyOn(workspaceStore, 'saveList').mockImplementation((workspaceId, listName, value) =>
      workspaceId === 'default'
        ? Promise.reject(new Error('disk full'))
        : saveList(workspaceId, listName, value),
    );

    await expect(session.forgetDocument(BANK_KEY)).rejects.toThrow('disk full');
    await session.switchWorkspace('workspace-1');

    expect(listedKeysOf(session)).toEqual({ tabs: [], recentFiles: [], isFavourite: false });
  });

  it('clears the earlier-version copy even when only an app-wide value still names the document', async () => {
    const { session, appState } = await startSession();
    await session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });
    session.updateWordGoals((wordGoals) => ({ ...wordGoals, [BANK_KEY]: 500 }));
    await session.switchWorkspace('default');
    await session.openDocument(GUIDE);
    await session.save();
    await session.switchWorkspace('workspace-1');
    expect(JSON.stringify(await appState.load())).toMatch(/bank/i);

    await session.forgetDocument(BANK_KEY);

    expect(JSON.stringify(await appState.load())).not.toMatch(/bank/i);
  });

  it('does not read a document again while it is held closed', async () => {
    const { session, documentFiles } = await startSession();
    await session.openDocument(BANK);
    session.holdDocumentClosed(BANK_KEY);
    const opened = vi.spyOn(documentFiles, 'open');

    await session.reloadDocuments([BANK]);
    await session.reopenWithEncoding(BANK_KEY, 'windows-1252');

    expect(opened).not.toHaveBeenCalled();
  });

  it('forgets a document in a workspace switched to while the others are being cleared', async () => {
    const { session } = await startSession();
    await openAsFavourite(session, BANK);
    await session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });
    await openAsFavourite(session, BANK);
    await session.createWorkspace({ name: 'Archive', kindId: 'markdownViewer' });

    const forgetting = session.forgetDocument(BANK_KEY);
    await session.switchWorkspace('workspace-1');
    await forgetting;

    expect(listedKeysOf(session)).toEqual({ tabs: [], recentFiles: [], isFavourite: false });
  });

  it('clears a workspace switched to meanwhile even when another cannot be saved', async () => {
    const { session, workspaceStore } = await startSession();
    await openAsFavourite(session, BANK);
    await session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });
    await openAsFavourite(session, BANK);
    await session.createWorkspace({ name: 'Archive', kindId: 'markdownViewer' });
    const saveList = workspaceStore.saveList.bind(workspaceStore);
    vi.spyOn(workspaceStore, 'saveList').mockImplementation((workspaceId, listName, value) =>
      workspaceId === 'default'
        ? Promise.reject(new Error('disk full'))
        : saveList(workspaceId, listName, value),
    );

    const forgetting = session.forgetDocument(BANK_KEY);
    await session.switchWorkspace('workspace-1');

    await expect(forgetting).rejects.toThrow('disk full');
    expect(listedKeysOf(session)).toEqual({ tabs: [], recentFiles: [], isFavourite: false });
  });

  it('leaves changes an earlier version made still to be taken over', async () => {
    const { session, workspaceStore, appState, documentFiles } = await startSession();
    await openAsFavourite(session, BANK);
    await session.save();
    await session.createWorkspace({ name: 'Handbook', kindId: 'markdownViewer' });
    const copy = (await appState.load()) as { favourites: unknown[] };
    const guide = { canonicalKey: GUIDE.toLowerCase(), displayPath: GUIDE, fileName: 'Guide.md' };
    await appState.save({ ...copy, favourites: [...copy.favourites, { location: guide, kind: 'file' }] });

    await session.forgetDocument(BANK_KEY);
    await session.save();
    const later = new ViewerSession({ documentFiles, appState, workspaceStore, now: () => 2_000 });
    await later.restore('default');

    expect(later.currentState().favourites.isFavourite(guide.canonicalKey)).toBe(true);
    expect(later.currentState().favourites.isFavourite(BANK_KEY)).toBe(false);
  });
});
