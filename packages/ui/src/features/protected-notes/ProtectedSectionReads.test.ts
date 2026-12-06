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
  type ProtectedStatus,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { ProtectedPictureUrls } from './ProtectedPictureUrls';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
// Lower case, so the fake names a locked section by the same key the window knows it by.
const JOURNAL = 'e:\\journal';
const TRAVEL = 'e:\\travel';
const PASSWORD = 'correct horse battery';

async function startViewer() {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(JOURNAL, PASSWORD);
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
  const section = () => latest?.protectedNotes;
  const showNotes = (name: string, notesLocationPath: string) =>
    controller.execute({ kind: 'createWorkspace', name, kindId: 'notes', notesLocationPath });
  const showUnlockedJournal = async () => {
    await showNotes('Journal', JOURNAL);
    await vi.waitFor(() => expect(section()?.notes).toHaveLength(1));
  };
  /** Anything saved in the session has the shown section looked at again. */
  const changeSession = () => controller.execute({ kind: 'setTypography', typography: 'book' });
  return { controller, session, protectedNotes, section, showNotes, showUnlockedJournal, changeSession };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Holds back the next listing until it is let go. */
function holdNextListing(protectedNotes: InMemoryProtectedNotes) {
  const list = protectedNotes.list.bind(protectedNotes);
  const held: { finish?: () => void } = {};
  vi.spyOn(protectedNotes, 'list').mockImplementationOnce(async (location) => {
    const listed = await list(location);
    await new Promise<void>((resolve) => (held.finish = resolve));
    return listed;
  });
  return held;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a first read of a section that fails after the section locked', () => {
  it('leaves the read the lock began to show the section', async () => {
    const viewer = await startViewer();
    const status = viewer.protectedNotes.status.bind(viewer.protectedNotes);
    let failFirstRead: (() => void) | undefined;
    let finishLockRead: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'status')
      .mockImplementationOnce(
        () => new Promise<ProtectedStatus>((_resolve, reject) => (failFirstRead = () => reject(new Error()))),
      )
      .mockImplementationOnce(async (location) => {
        await new Promise<void>((resolve) => (finishLockRead = resolve));
        return status(location);
      });
    await viewer.showNotes('Journal', JOURNAL);
    await vi.waitFor(() => expect(failFirstRead).toBeDefined());
    await viewer.protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(finishLockRead).toBeDefined());

    failFirstRead?.();
    await settle();
    finishLockRead?.();

    await vi.waitFor(() => expect(viewer.section()?.state).toBe('locked'));
  });
});

describe('an answer for a left section while the shown one is being read', () => {
  it('does not have the shown section read a second time', async () => {
    const viewer = await startViewer();
    await viewer.showUnlockedJournal();
    let forget: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'forgetThisPc').mockImplementationOnce(
      () => new Promise<void>((resolve) => (forget = resolve)),
    );
    const forgetting = viewer.controller.execute({ kind: 'forgetProtectedOnThisPc' });
    const readStatus = viewer.protectedNotes.status.bind(viewer.protectedNotes);
    const status = vi
      .spyOn(viewer.protectedNotes, 'status')
      .mockImplementation((location) =>
        location === TRAVEL ? new Promise<ProtectedStatus>(() => undefined) : readStatus(location),
      );
    await viewer.showNotes('Travel', TRAVEL);
    await vi.waitFor(() => expect(status).toHaveBeenCalledWith(TRAVEL));

    forget?.();
    await forgetting;
    await viewer.changeSession();
    await settle();

    expect(status.mock.calls).toEqual([[TRAVEL]]);
  });
});

describe('an earlier read that ends after its section was left and shown again', () => {
  it('does not have the section read once more while the newer read is under way', async () => {
    const viewer = await startViewer();
    const readStatus = viewer.protectedNotes.status.bind(viewer.protectedNotes);
    const heldReads: (() => void)[] = [];
    vi.spyOn(viewer.protectedNotes, 'status').mockImplementation((location) =>
      location === JOURNAL
        ? new Promise<ProtectedStatus>((resolve) => heldReads.push(() => resolve(readStatus(location))))
        : readStatus(location),
    );
    await viewer.showNotes('Journal', JOURNAL);
    await vi.waitFor(() => expect(heldReads).toHaveLength(1));
    const journalId = viewer.session.shownWorkspace()?.id ?? '';
    await viewer.showNotes('Travel', TRAVEL);
    await viewer.controller.execute({ kind: 'switchWorkspace', workspaceId: journalId });
    await vi.waitFor(() => expect(heldReads).toHaveLength(2));

    heldReads[0]?.();
    await settle();
    await viewer.changeSession();
    await settle();

    expect(heldReads).toHaveLength(2);
  });
});

describe('a listing thrown away because the section locked meanwhile', () => {
  it.each([
    ['a read of the section', { kind: 'forgetProtectedOnThisPc' }],
    ['a new note', { kind: 'createProtectedNote', title: 'Passport' }],
  ] as const)('starts no new list of its pictures after %s', async (_asked, command) => {
    const viewer = await startViewer();
    await viewer.showUnlockedJournal();
    const held = holdNextListing(viewer.protectedNotes);
    const asking = viewer.controller.execute(command);
    await vi.waitFor(() => expect(held.finish).toBeDefined());
    await viewer.protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(viewer.section()?.state).toBe('locked'));
    const relist = vi.spyOn(ProtectedPictureUrls.prototype, 'relist');

    held.finish?.();
    await asking;

    expect(relist).not.toHaveBeenCalled();
  });
});

describe('a lock that ends after its section was left and shown again', () => {
  async function leaveAndReturnDuringALock(endLock: (lock: () => Promise<void>) => Promise<void>) {
    const viewer = await startViewer();
    await viewer.showUnlockedJournal();
    const journalId = viewer.session.shownWorkspace()?.id ?? '';
    const lock = viewer.protectedNotes.lock.bind(viewer.protectedNotes);
    let finishLock: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'lockAll').mockRejectedValue(new Error('lock all failed'));
    vi.spyOn(viewer.protectedNotes, 'lock').mockImplementationOnce(async (location) => {
      await new Promise<void>((resolve) => (finishLock = resolve));
      await endLock(() => lock(location));
    });
    const locking = viewer.controller.execute({ kind: 'lockProtectedNotes' }).catch(() => undefined);
    await vi.waitFor(() => expect(finishLock).toBeDefined());
    await viewer.showNotes('Travel', TRAVEL);
    await viewer.controller.execute({ kind: 'switchWorkspace', workspaceId: journalId });
    await vi.waitFor(() => expect(viewer.section()?.notes).toHaveLength(1));
    const end = async () => {
      finishLock?.();
      await locking;
      await settle();
    };
    return { ...viewer, end };
  }

  it('shows the section locked', async () => {
    let finishFollowedRead: (() => void) | undefined;
    // The call returns while the read begun by following the lock is still under way.
    const viewer = await leaveAndReturnDuringALock(async (lock) => {
      await lock();
      await vi.waitFor(() => expect(finishFollowedRead).toBeDefined());
    });
    const status = viewer.protectedNotes.status.bind(viewer.protectedNotes);
    vi.spyOn(viewer.protectedNotes, 'status').mockImplementationOnce(async (location) => {
      await new Promise<void>((resolve) => (finishFollowedRead = resolve));
      return status(location);
    });

    await viewer.end();
    finishFollowedRead?.();
    await settle();

    expect(viewer.section()).toMatchObject({ state: 'locked', notes: [] });
  });

  it('lists the notes again when the lock failed', async () => {
    const viewer = await leaveAndReturnDuringALock(() => Promise.reject(new Error('the lock failed')));

    await viewer.end();

    expect(viewer.section()?.state).toBe('unlocked');
    expect(viewer.section()?.notes).toHaveLength(1);
  });
});

type Viewer = Awaited<ReturnType<typeof startViewer>>;

/** Holds back the next status read; its answer is what the section is when asked, or when let go. */
function holdNextStatus(protectedNotes: InMemoryProtectedNotes, answeredAs: 'asked' | 'letGo' = 'letGo') {
  const status = protectedNotes.status.bind(protectedNotes);
  const held: { finish?: () => void } = {};
  vi.spyOn(protectedNotes, 'status').mockImplementationOnce(async (location) => {
    const answerWhenAsked = await status(location);
    await new Promise<void>((resolve) => (held.finish = resolve));
    return answeredAs === 'asked' ? answerWhenAsked : status(location);
  });
  return held;
}

function failNextStatus(protectedNotes: InMemoryProtectedNotes) {
  vi.spyOn(protectedNotes, 'status').mockRejectedValueOnce(new Error('the folder cannot be read'));
}

const unlock = (viewer: Viewer) =>
  viewer.controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });

function unlockWithWarning(viewer: Viewer) {
  const realUnlock = viewer.protectedNotes.unlock.bind(viewer.protectedNotes);
  vi.spyOn(viewer.protectedNotes, 'unlock').mockImplementationOnce(async (...attempt) => ({
    ...(await realUnlock(...attempt)),
    folderWarning: 'olderNotes',
  }));
  return unlock(viewer);
}

async function unlockedViewer() {
  const viewer = await startViewer();
  await viewer.showUnlockedJournal();
  return viewer;
}

describe('a lock from outside the window', () => {
  it('shows the section locked while its state is still being read', async () => {
    const viewer = await unlockedViewer();
    const held = holdNextStatus(viewer.protectedNotes);

    await viewer.protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(held.finish).toBeDefined());

    expect(viewer.section()).toMatchObject({ state: 'locked', notes: [] });
  });

  it('shows the section locked when its state cannot be read, and it can be unlocked again', async () => {
    const viewer = await unlockedViewer();
    failNextStatus(viewer.protectedNotes);

    await viewer.protectedNotes.lock(JOURNAL);
    await settle();

    expect(viewer.section()).toMatchObject({ state: 'locked', notes: [] });
    await unlock(viewer);
    expect(viewer.section()).toMatchObject({ state: 'unlocked' });
    expect(viewer.section()?.notes).toHaveLength(1);
  });

  it('shows the section unlocked once the read finds another window unlocked it', async () => {
    const viewer = await unlockedViewer();
    const held = holdNextStatus(viewer.protectedNotes);
    await viewer.protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(held.finish).toBeDefined());
    await viewer.protectedNotes.unlock(JOURNAL, PASSWORD, false);

    held.finish?.();

    await vi.waitFor(() => expect(viewer.section()?.notes).toHaveLength(1));
    expect(viewer.section()?.state).toBe('unlocked');
  });

  it('keeps what an unlock showed when a read asked before it answers late', async () => {
    const viewer = await unlockedViewer();
    const held = holdNextStatus(viewer.protectedNotes, 'asked');
    await viewer.protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(held.finish).toBeDefined());
    await unlockWithWarning(viewer);

    held.finish?.();
    await settle();

    expect(viewer.section()).toMatchObject({ state: 'unlocked', folderWarning: 'olderNotes', notes: [] });
  });

  it('does not throw away the read of an unlock when a read asked before it answers first', async () => {
    const viewer = await unlockedViewer();
    const followed = holdNextStatus(viewer.protectedNotes, 'asked');
    await viewer.protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(followed.finish).toBeDefined());
    const afterUnlock = holdNextStatus(viewer.protectedNotes);
    const unlocking = unlock(viewer);
    await vi.waitFor(() => expect(afterUnlock.finish).toBeDefined());

    followed.finish?.();
    await settle();
    afterUnlock.finish?.();
    await unlocking;

    expect(viewer.section()?.state).toBe('unlocked');
    expect(viewer.section()?.notes).toHaveLength(1);
  });
});

describe('a lock asked for in the window', () => {
  const lockCommand = { kind: 'lockProtectedNotes' } as const;

  /** The lock succeeds without the window having heard it announced yet. */
  const lockUnannounced = (viewer: Viewer) =>
    vi.spyOn(viewer.protectedNotes, 'lock').mockResolvedValueOnce(undefined);

  it('shows the section locked while its state is still being read', async () => {
    const viewer = await unlockedViewer();
    lockUnannounced(viewer);
    const held = holdNextStatus(viewer.protectedNotes);

    const locking = viewer.controller.execute(lockCommand);
    await vi.waitFor(() => expect(held.finish).toBeDefined());

    expect(viewer.section()).toMatchObject({ state: 'locked', notes: [] });
    held.finish?.();
    await locking;
  });

  it('shows the section locked when its state cannot be read after the lock', async () => {
    const viewer = await unlockedViewer();
    lockUnannounced(viewer);
    failNextStatus(viewer.protectedNotes);

    await viewer.controller.execute(lockCommand);

    expect(viewer.section()).toMatchObject({ state: 'locked', notes: [] });
  });

  it('forgets the folder warning of the section it locked, though its state cannot be read', async () => {
    const viewer = await unlockedViewer();
    await viewer.protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(viewer.section()?.state).toBe('locked'));
    await unlockWithWarning(viewer);
    lockUnannounced(viewer);
    failNextStatus(viewer.protectedNotes);

    await viewer.controller.execute(lockCommand);

    expect(viewer.section()?.state).toBe('locked');
    expect(viewer.section()?.folderWarning).toBeUndefined();
  });

  it('shows the section as locked without its list when the lock failed and its state cannot be read', async () => {
    const viewer = await unlockedViewer();
    vi.spyOn(viewer.protectedNotes, 'lock').mockRejectedValueOnce(new Error('the lock failed'));
    vi.spyOn(viewer.protectedNotes, 'lockAll').mockRejectedValueOnce(new Error('lock all failed'));
    failNextStatus(viewer.protectedNotes);

    await viewer.controller.execute(lockCommand).catch(() => undefined);

    expect(viewer.section()).toMatchObject({ state: 'lockedUnknown', notes: [] });
  });
});

describe('a lock that answers after a newer unlock of its section', () => {
  /** The section locks and is announced, but the call that asked for it has not returned. */
  async function lockWithHeldAnswer() {
    const viewer = await unlockedViewer();
    const lock = viewer.protectedNotes.lock.bind(viewer.protectedNotes);
    const held: { finish?: () => void } = {};
    vi.spyOn(viewer.protectedNotes, 'lock').mockImplementationOnce(async (location) => {
      await lock(location);
      await new Promise<void>((resolve) => (held.finish = resolve));
    });
    const locking = viewer.controller.execute({ kind: 'lockProtectedNotes' });
    await vi.waitFor(() => expect(viewer.section()?.state).toBe('locked'));
    const answerLock = async () => {
      held.finish?.();
      await locking;
      await settle();
    };
    return { ...viewer, answerLock };
  }

  it('keeps the folder warning of that unlock in place of the notes', async () => {
    const viewer = await lockWithHeldAnswer();
    await unlockWithWarning(viewer);

    await viewer.answerLock();

    expect(viewer.section()).toMatchObject({ state: 'unlocked', folderWarning: 'olderNotes', notes: [] });
  });

  it('keeps the warning when the unlock answered while another section was shown', async () => {
    const viewer = await lockWithHeldAnswer();
    const journalId = viewer.session.shownWorkspace()?.id ?? '';
    const realUnlock = viewer.protectedNotes.unlock.bind(viewer.protectedNotes);
    let answerUnlock: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'unlock').mockImplementationOnce(async (...attempt) => {
      const unlocked = await realUnlock(...attempt);
      await new Promise<void>((resolve) => (answerUnlock = resolve));
      return { ...unlocked, folderWarning: 'olderNotes' };
    });
    const unlocking = unlock(viewer);
    await vi.waitFor(() => expect(answerUnlock).toBeDefined());
    await viewer.showNotes('Travel', TRAVEL);
    answerUnlock?.();
    await unlocking;

    await viewer.answerLock();
    await viewer.controller.execute({ kind: 'switchWorkspace', workspaceId: journalId });

    await vi.waitFor(() =>
      expect(viewer.section()).toMatchObject({ state: 'unlocked', folderWarning: 'olderNotes', notes: [] }),
    );
  });
});
