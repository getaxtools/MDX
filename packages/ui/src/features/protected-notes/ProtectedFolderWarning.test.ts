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
  ProtectedNotesError,
  type UnlockResult,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
// Lower case, so the fake names a locked section by the same key the window knows it by.
const JOURNAL = 'e:\\journal';
const TRAVEL = 'e:\\travel';
const PASSWORD = 'correct horse battery';

async function startWithTwoSections() {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(TRAVEL, PASSWORD);
  await protectedNotes.create(TRAVEL, { title: 'Passport', folder: '' });
  await protectedNotes.setUp(JOURNAL, PASSWORD);
  await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
  await protectedNotes.lock(JOURNAL);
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
  const notice = () => latest?.notice;
  const titles = () => section()?.notes.map((note) => note.title);
  const createWorkspace = (name: string, notesLocationPath: string) =>
    controller.execute({ kind: 'createWorkspace', name, kindId: 'notes', notesLocationPath });
  await createWorkspace('Journal', JOURNAL);
  await untilKindCodeIsBuilt(() => section()?.state === 'locked');
  const journalId = session.shownWorkspace()?.id ?? '';
  const showTravel = async () => {
    await createWorkspace('Travel', TRAVEL);
    await vi.waitFor(() => expect(titles()).toEqual(['Passport']));
  };
  const showJournal = async () => {
    await controller.execute({ kind: 'switchWorkspace', workspaceId: journalId });
    await vi.waitFor(() => expect(section()).toBeDefined());
  };
  const unlock = () =>
    controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });
  const unlockWithWarning = () => {
    protectedNotes.findOlderFolderOnNextUnlock(JOURNAL);
    return unlock();
  };
  return {
    controller,
    journalId,
    protectedNotes,
    section,
    notice,
    titles,
    showTravel,
    showJournal,
    unlock,
    unlockWithWarning,
  };
}

describe('a folder warning on a section that is left', () => {
  it('is shown again on return, on its own section only, until the folder is kept', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();

    await viewer.showTravel();
    expect(viewer.section()?.folderWarning).toBeUndefined();
    await viewer.showJournal();
    expect(viewer.section()).toMatchObject({ folderWarning: 'olderNotes', notes: [] });
    await viewer.controller.execute({ kind: 'acceptProtectedFolder' });

    expect(viewer.section()?.folderWarning).toBeUndefined();
    expect(viewer.titles()).toEqual(['Bank details']);
  });

  it('is shown on return when the unlock answers after the switch', async () => {
    const viewer = await startWithTwoSections();
    viewer.protectedNotes.findOlderFolderOnNextUnlock(JOURNAL);
    const realUnlock = viewer.protectedNotes.unlock.bind(viewer.protectedNotes);
    let answer: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'unlock').mockImplementationOnce(async (...attempt) => {
      const unlocked = await realUnlock(...attempt);
      return new Promise<UnlockResult>((resolve) => (answer = () => resolve(unlocked)));
    });
    const unlocking = viewer.unlock();
    await vi.waitFor(() => expect(answer).toBeDefined());
    await viewer.showTravel();

    answer?.();
    await unlocking;
    expect(viewer.section()?.folderWarning).toBeUndefined();
    await viewer.showJournal();

    expect(viewer.section()).toMatchObject({ folderWarning: 'olderNotes', notes: [] });
  });

  it('is not shown again once keeping the folder answers after the switch', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();
    const keepFolder = viewer.protectedNotes.acceptFolder.bind(viewer.protectedNotes);
    let answer: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'acceptFolder').mockImplementationOnce(
      (location) => new Promise<void>((resolve) => (answer = () => resolve(keepFolder(location)))),
    );
    const accepting = viewer.controller.execute({ kind: 'acceptProtectedFolder' });
    await viewer.showTravel();

    answer?.();
    await accepting;
    await viewer.showJournal();

    expect(viewer.section()?.folderWarning).toBeUndefined();
    expect(viewer.titles()).toEqual(['Bank details']);
  });

  it('is gone with a lock of the left section, which comes back naming no note', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();
    await viewer.showTravel();

    await viewer.protectedNotes.lock(JOURNAL);
    await viewer.showJournal();

    expect(viewer.section()).toMatchObject({ state: 'locked', notes: [] });
    expect(viewer.section()?.folderWarning).toBeUndefined();
  });

  it('does not outlast a lock of the left section that another window then unlocks', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();
    await viewer.showTravel();

    await viewer.protectedNotes.lock(JOURNAL);
    await viewer.protectedNotes.unlock(JOURNAL, PASSWORD, false);
    await viewer.showJournal();

    expect(viewer.section()?.folderWarning).toBeUndefined();
    expect(viewer.titles()).toEqual(['Bank details']);
  });
});

describe('a section left and shown again before its unlock answers', () => {
  /** The folder is unlocked already, but the answer, which may carry a warning, is held back. */
  async function returnDuringAnUnlock(
    answerWith: (unlocked: UnlockResult) => Promise<UnlockResult>,
    { findsOlderFolder = false } = {},
  ) {
    const viewer = await startWithTwoSections();
    if (findsOlderFolder) viewer.protectedNotes.findOlderFolderOnNextUnlock(JOURNAL);
    const realUnlock = viewer.protectedNotes.unlock.bind(viewer.protectedNotes);
    let answer: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'unlock').mockImplementationOnce(async (...attempt) => {
      const unlocked = await realUnlock(...attempt);
      await new Promise<void>((resolve) => (answer = resolve));
      return answerWith(unlocked);
    });
    const unlocking = viewer.unlock();
    await vi.waitFor(() => expect(answer).toBeDefined());
    await viewer.showTravel();
    await viewer.showJournal();
    const finishUnlock = async () => {
      answer?.();
      await unlocking;
    };
    return { ...viewer, finishUnlock };
  }

  it('names no note while the answer is awaited, then shows the warning', async () => {
    const viewer = await returnDuringAnUnlock((unlocked) => Promise.resolve(unlocked), {
      findsOlderFolder: true,
    });

    expect(viewer.section()).toMatchObject({ state: 'locked', isBusy: true, notes: [] });
    await viewer.finishUnlock();

    expect(viewer.section()).toMatchObject({ state: 'unlocked', folderWarning: 'olderNotes', notes: [] });
  });

  it('lists the notes once an answer without a warning arrives', async () => {
    const viewer = await returnDuringAnUnlock((unlocked) => Promise.resolve(unlocked));

    await viewer.finishUnlock();

    expect(viewer.titles()).toEqual(['Bank details']);
  });

  it('shows what the section is when the unlock fails after another window unlocked it', async () => {
    const viewer = await returnDuringAnUnlock(() => Promise.reject(new ProtectedNotesError('unlockFailed')));

    await viewer.finishUnlock();

    expect(viewer.section()?.state).toBe('unlocked');
    expect(viewer.titles()).toEqual(['Bank details']);
  });
});

describe('a folder that could not be kept', () => {
  it('leaves the warning in place of the notes and says so', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();
    vi.spyOn(viewer.protectedNotes, 'acceptFolder').mockRejectedValueOnce(
      new ProtectedNotesError('accessDenied'),
    );

    await viewer.controller.execute({ kind: 'acceptProtectedFolder' });

    expect(viewer.section()).toMatchObject({ folderWarning: 'olderNotes', notes: [] });
    expect(viewer.notice()).toBe(
      'The folder could not be kept, so the notes stay hidden. Try again, or lock Protected Notes.',
    );
  });

  it('says nothing of it when the section turns out to be locked', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();
    vi.spyOn(viewer.protectedNotes, 'acceptFolder').mockImplementationOnce(() => {
      // Locked in a way this window was never told of.
      vi.spyOn(viewer.protectedNotes, 'status').mockResolvedValue({
        isSetUp: true,
        isUnlocked: false,
        canUnlockOnThisPc: false,
        isReencrypting: false,
        generation: 1_000,
      });
      return Promise.reject(new ProtectedNotesError('locked'));
    });

    await viewer.controller.execute({ kind: 'acceptProtectedFolder' });

    expect(viewer.section()?.state).toBe('locked');
    expect(viewer.notice()).toBeUndefined();
  });
});

describe('a folder warning on a section that could not be locked', () => {
  it('stays in place of the notes', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();
    vi.spyOn(viewer.protectedNotes, 'lock').mockRejectedValueOnce(new ProtectedNotesError('accessDenied'));
    vi.spyOn(viewer.protectedNotes, 'lockAll').mockRejectedValue(new Error('lock all failed'));

    await viewer.controller.execute({ kind: 'lockProtectedNotes' }).catch(() => undefined);

    expect(viewer.section()).toMatchObject({ state: 'unlocked', folderWarning: 'olderNotes', notes: [] });
  });
});

describe('a lock announcement that arrives late', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('older than an unlock does not delete its folder warning', async () => {
    const viewer = await startWithTwoSections();
    const generationOfTheLock = (await viewer.protectedNotes.status(JOURNAL)).generation;
    await viewer.unlockWithWarning();

    viewer.protectedNotes.announceLockAt([JOURNAL], generationOfTheLock);
    await settle();

    expect(viewer.section()).toMatchObject({ state: 'unlocked', folderWarning: 'olderNotes', notes: [] });
    expect(viewer.titles()).toEqual([]);
  });

  it('newer than an unlock still locks the section and drops its folder warning', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();

    await viewer.protectedNotes.lock(JOURNAL);

    await vi.waitFor(() => expect(viewer.section()?.state).toBe('locked'));
    expect(viewer.section()?.folderWarning).toBeUndefined();
  });

  it('is not followed by a read that lists the notes without the warning', async () => {
    const viewer = await startWithTwoSections();
    const generationOfTheLock = (await viewer.protectedNotes.status(JOURNAL)).generation;
    await viewer.unlockWithWarning();
    const list = vi.spyOn(viewer.protectedNotes, 'list');

    viewer.protectedNotes.announceLockAt([JOURNAL], generationOfTheLock);
    await settle();

    expect(list).not.toHaveBeenCalled();
  });
});

describe('a status that answers older than an unlock already applied', () => {
  it('is not shown, and nothing is listed from it', async () => {
    const viewer = await startWithTwoSections();
    const staleStatus = await viewer.protectedNotes.status(JOURNAL);
    await viewer.unlockWithWarning();
    await viewer.showTravel();
    vi.spyOn(viewer.protectedNotes, 'status').mockResolvedValueOnce(staleStatus);

    await viewer.controller.execute({ kind: 'switchWorkspace', workspaceId: viewer.journalId });

    await vi.waitFor(() => expect(viewer.section()).toBeUndefined());
  });
});

describe('the generation an unlock answered with', () => {
  it('holds back a lock announcement older than it while the read after the unlock is under way', async () => {
    const viewer = await startWithTwoSections();
    const generationOfTheLock = (await viewer.protectedNotes.status(JOURNAL)).generation;
    const realStatus = viewer.protectedNotes.status.bind(viewer.protectedNotes);
    let releaseStatus: () => void = () => undefined;
    vi.spyOn(viewer.protectedNotes, 'status').mockImplementationOnce(async (location) => {
      const status = await realStatus(location);
      await new Promise<void>((resolve) => (releaseStatus = resolve));
      return status;
    });
    const unlocking = viewer.unlockWithWarning();
    await vi.waitFor(() => expect(viewer.section()?.isBusy).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));

    viewer.protectedNotes.announceLockAt([JOURNAL], generationOfTheLock);
    releaseStatus();
    await unlocking;

    expect(viewer.section()).toMatchObject({ folderWarning: 'olderNotes', notes: [] });
  });
});

describe('a listing that comes back after a newer status was shown', () => {
  it('is dropped', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlock();
    await vi.waitFor(() => expect(viewer.titles()).toEqual(['Bank details']));
    let release: () => void = () => undefined;
    const list = vi.spyOn(viewer.protectedNotes, 'list').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve([
              {
                noteId: 'a'.repeat(32),
                title: 'Old listing',
                folder: '',
                kind: 'note',
                modifiedMs: 1,
                state: 'current',
              },
            ]);
        }),
    );
    const slowRead = viewer.controller.execute({ kind: 'forgetProtectedOnThisPc' });
    await vi.waitFor(() => expect(list).toHaveBeenCalled());
    await viewer.protectedNotes.unlock(JOURNAL, PASSWORD, false);
    await viewer.controller.execute({ kind: 'forgetProtectedOnThisPc' });

    release();
    await slowRead;

    expect(viewer.titles()).toEqual(['Bank details']);
  });
});

/** Another app window on the same sections, showing the Journal Notes workspace. */
async function openSecondWindowOnJournal(protectedNotes: InMemoryProtectedNotes) {
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles(),
    appState: new InMemoryAppState(),
    workspaceStore: new InMemoryWorkspaceStore(),
    kindRegistry: ALL_KINDS_BUILT,
    now: () => 1_000,
    createId: () => 'second-window-workspace',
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
  await vi.waitFor(() => expect(section()).toBeDefined());
  return { controller, section };
}

describe('a folder warning found by an unlock in another window', () => {
  it('shows the same warning and no notes in a second window', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();

    const secondWindow = await openSecondWindowOnJournal(viewer.protectedNotes);

    expect(secondWindow.section()).toMatchObject({
      state: 'unlocked',
      folderWarning: 'olderNotes',
      notes: [],
    });
  });

  it('lists the notes in the second window once it keeps the folder', async () => {
    const viewer = await startWithTwoSections();
    await viewer.unlockWithWarning();
    const secondWindow = await openSecondWindowOnJournal(viewer.protectedNotes);

    await secondWindow.controller.execute({ kind: 'acceptProtectedFolder' });

    expect(secondWindow.section()?.folderWarning).toBeUndefined();
    expect(secondWindow.section()?.notes.map((note) => note.title)).toEqual(['Bank details']);
  });

  /** This window lists the notes; another then unlocks the section again and finds its folder older. */
  async function warnedElsewhereWhileListed() {
    const viewer = await startWithTwoSections();
    await viewer.unlock();
    await vi.waitFor(() => expect(viewer.titles()).toEqual(['Bank details']));
    viewer.protectedNotes.findOlderFolderOnNextUnlock(JOURNAL);
    await viewer.protectedNotes.unlock(JOURNAL, PASSWORD, false);
    return viewer;
  }

  it('shows the warning in place of the notes when a note is opened after it', async () => {
    const viewer = await warnedElsewhereWhileListed();
    const noteId = viewer.section()?.notes[0]?.noteId ?? '';

    await viewer.controller.execute({ kind: 'openProtectedNote', noteId });

    expect(viewer.section()).toMatchObject({ state: 'unlocked', folderWarning: 'olderNotes', notes: [] });
    expect(viewer.notice()).toBe(
      'A folder warning waits in another window. Keep the folder there or here, or lock Protected Notes.',
    );
  });

  it('shows the warning in place of the notes when a note is created after it', async () => {
    const viewer = await warnedElsewhereWhileListed();

    await viewer.controller.execute({ kind: 'createProtectedNote', title: 'Passport' });

    expect(viewer.section()).toMatchObject({ state: 'unlocked', folderWarning: 'olderNotes', notes: [] });
    expect(viewer.notice()).toBe(
      'A folder warning waits in another window. Keep the folder there or here, or lock Protected Notes.',
    );
  });
});
