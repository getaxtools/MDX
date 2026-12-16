import { ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryNoteFiles,
  InMemoryNotesLocations,
  InMemoryProtectedNotes,
  InMemoryWorkspaceStore,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'e:\\journal';

async function windowShowingTheUnlockedJournal() {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(JOURNAL, 'correct horse battery');
  await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
  let nextId = 0;
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles(),
    appState: new InMemoryAppState(),
    workspaceStore: new InMemoryWorkspaceStore(),
    kindRegistry: ALL_KINDS_BUILT,
    now: () => 1_000,
    createId: () => `workspace-${String((nextId += 1))}`,
  });
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests(),
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    notesLocations: new InMemoryNotesLocations(),
    noteFiles: new InMemoryNoteFiles(),
    protectedNotes,
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  session.updateWorkspaceKinds(() =>
    WorkspaceKindsState.fromSaved(
      { enabledKindIds: ['markdownViewer', 'notes'], activeKindId: 'markdownViewer' },
      ALL_KINDS_BUILT,
    ),
  );
  await controller.execute({
    kind: 'createWorkspace',
    name: 'Journal',
    kindId: 'notes',
    notesLocationPath: JOURNAL,
  });
  const section = () => latest?.protectedNotes;
  await untilKindCodeIsBuilt(() => section()?.notes.length === 1);
  return { controller, protectedNotes, section };
}

/** The lock fails, and so does locking every section and every read of the section after them. */
async function failEveryLockAndTheReadAfterIt(
  viewer: Awaited<ReturnType<typeof windowShowingTheUnlockedJournal>>,
) {
  vi.spyOn(viewer.protectedNotes, 'lock').mockRejectedValue(new Error('the lock failed'));
  const lockAll = vi.spyOn(viewer.protectedNotes, 'lockAll').mockRejectedValue(new Error('lock all failed'));
  const readStatus = vi.spyOn(viewer.protectedNotes, 'status').mockRejectedValue(new Error('unreadable'));
  await expect(viewer.controller.execute({ kind: 'lockProtectedNotes' })).rejects.toThrow('the lock failed');
  return { lockAll, readStatus };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a lock that failed', () => {
  it('locks every section instead, so the keys are gone and the section shows as locked', async () => {
    const viewer = await windowShowingTheUnlockedJournal();
    vi.spyOn(viewer.protectedNotes, 'lock').mockRejectedValue(new Error('the lock failed'));

    await viewer.controller.execute({ kind: 'lockProtectedNotes' });

    expect(viewer.section()).toMatchObject({ state: 'locked', notes: [] });
    expect((await viewer.protectedNotes.status(JOURNAL)).isUnlocked).toBe(false);
  });

  it('shows the section as still unlocked when locking every section fails and the read works', async () => {
    const viewer = await windowShowingTheUnlockedJournal();
    vi.spyOn(viewer.protectedNotes, 'lock').mockRejectedValue(new Error('the lock failed'));
    vi.spyOn(viewer.protectedNotes, 'lockAll').mockRejectedValue(new Error('lock all failed'));

    await expect(viewer.controller.execute({ kind: 'lockProtectedNotes' })).rejects.toThrow(
      'the lock failed',
    );

    expect(viewer.section()?.state).toBe('unlocked');
  });
});

describe('a lock that failed, locking every section that failed, and a section that cannot be read', () => {
  it('shows the section with no way to tell its notes, not as unlocked and empty', async () => {
    const viewer = await windowShowingTheUnlockedJournal();

    await failEveryLockAndTheReadAfterIt(viewer);

    expect(viewer.section()).toMatchObject({ state: 'lockedUnknown', notes: [] });
  });

  it('reads the section again on retry and shows what it really is', async () => {
    const viewer = await windowShowingTheUnlockedJournal();
    const { readStatus } = await failEveryLockAndTheReadAfterIt(viewer);
    readStatus.mockRestore();

    await viewer.controller.execute({ kind: 'retryProtectedRead' });

    expect(viewer.section()?.state).toBe('unlocked');
    expect(viewer.section()?.notes.map((note) => note.title)).toEqual(['Bank details']);
  });

  it('stays as it was when the retry cannot read the section either', async () => {
    const viewer = await windowShowingTheUnlockedJournal();
    await failEveryLockAndTheReadAfterIt(viewer);

    await viewer.controller.execute({ kind: 'retryProtectedRead' });

    expect(viewer.section()).toMatchObject({ state: 'lockedUnknown', notes: [] });
  });

  it('locks every section from the unknown state, which wipes the keys', async () => {
    const viewer = await windowShowingTheUnlockedJournal();
    const { lockAll, readStatus } = await failEveryLockAndTheReadAfterIt(viewer);
    lockAll.mockRestore();
    readStatus.mockRestore();

    await viewer.controller.execute({ kind: 'lockAllProtectedNotes' });

    expect(viewer.section()).toMatchObject({ state: 'locked', notes: [] });
    expect((await viewer.protectedNotes.status(JOURNAL)).isUnlocked).toBe(false);
  });

  it('knows the section locked after locking every section even when it still cannot be read', async () => {
    const viewer = await windowShowingTheUnlockedJournal();
    const { lockAll } = await failEveryLockAndTheReadAfterIt(viewer);
    lockAll.mockRestore();

    await viewer.controller.execute({ kind: 'lockAllProtectedNotes' });

    expect(viewer.section()).toMatchObject({ state: 'locked', notes: [] });
  });

  it('stays unknown when locking every section fails again', async () => {
    const viewer = await windowShowingTheUnlockedJournal();
    await failEveryLockAndTheReadAfterIt(viewer);

    await expect(viewer.controller.execute({ kind: 'lockAllProtectedNotes' })).rejects.toThrow(
      'lock all failed',
    );

    expect(viewer.section()?.state).toBe('lockedUnknown');
  });
});

describe('a retry to read the section', () => {
  it('reads nothing while the section is known', async () => {
    const viewer = await windowShowingTheUnlockedJournal();
    const readStatus = vi.spyOn(viewer.protectedNotes, 'status');

    await viewer.controller.execute({ kind: 'retryProtectedRead' });

    expect(readStatus).not.toHaveBeenCalled();
    expect(viewer.section()?.state).toBe('unlocked');
  });

  it('reads once when asked twice while the first is under way', async () => {
    const viewer = await windowShowingTheUnlockedJournal();
    const { readStatus } = await failEveryLockAndTheReadAfterIt(viewer);
    let finishRead: (() => void) | undefined;
    const status = viewer.protectedNotes.status.bind(viewer.protectedNotes);
    readStatus.mockClear();
    readStatus.mockImplementationOnce(async (location) => {
      await new Promise<void>((resolve) => (finishRead = resolve));
      return status(location);
    });

    const first = viewer.controller.execute({ kind: 'retryProtectedRead' });
    await vi.waitFor(() => expect(finishRead).toBeDefined());
    await viewer.controller.execute({ kind: 'retryProtectedRead' });
    const readsStarted = readStatus.mock.calls.length;
    finishRead?.();
    await first;

    expect(readsStarted).toBe(1);
  });
});
