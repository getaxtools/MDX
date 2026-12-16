import { ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentExport,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryNoteFiles,
  InMemoryNotesLocations,
  InMemoryProtectedNotes,
  InMemoryWorkspaceStore,
  ProtectedNotesError,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const PASSWORD = 'correct horse battery';
const TRAVEL = 'E:\\Travel';

async function startUnlockedWithBankDetails() {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(JOURNAL, PASSWORD);
  const bankId = await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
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
  const documentExport = new InMemoryDocumentExport();
  const controller = new ViewerController({
    session,
    documentExport,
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
  const snapshot = () => {
    if (!latest) throw new Error('no snapshot published');
    return latest;
  };
  await untilKindCodeIsBuilt(() => snapshot().protectedNotes?.state === 'locked');
  await controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });
  const openBankDetails = () => controller.execute({ kind: 'openProtectedNote', noteId: bankId });
  return { controller, session, documentExport, protectedNotes, snapshot, openBankDetails };
}

const tabNamesOf = (snapshot: ViewerSnapshot) =>
  snapshot.viewer.tabStrip.tabs().map((tab) => tab.location.fileName);

describe('opening a protected note that changed on disk', () => {
  it('a note refused as damaged does not open and the notice says it was damaged or changed outside MDX', async () => {
    const { protectedNotes, snapshot, openBankDetails } = await startUnlockedWithBankDetails();
    vi.spyOn(protectedNotes, 'open').mockRejectedValue(new ProtectedNotesError('tampered'));

    await openBankDetails();

    expect(tabNamesOf(snapshot())).toEqual([]);
    expect(snapshot().notice).toBe(
      'The protected note "Bank details" is damaged or was changed outside MDX.',
    );
  });

  it('restored old file: the note opens with a warning that an older copy replaced it', async () => {
    const { protectedNotes, snapshot, openBankDetails } = await startUnlockedWithBankDetails();
    const open = protectedNotes.open.bind(protectedNotes);
    vi.spyOn(protectedNotes, 'open').mockImplementation(async (location, noteId) => ({
      ...(await open(location, noteId)),
      isOlderCopy: true,
    }));

    await openBankDetails();

    expect(tabNamesOf(snapshot())).toEqual(['Bank details']);
    expect(snapshot().notice).toBe(
      'An older copy replaced the protected note "Bank details". It may be missing recent changes.',
    );
  });
});

describe('what named a protected note, once the section locks', () => {
  it.each(['damaged', 'an older copy'])('drops the notice that a note is %s', async (problem) => {
    const { controller, protectedNotes, snapshot, openBankDetails } = await startUnlockedWithBankDetails();
    const open = protectedNotes.open.bind(protectedNotes);
    vi.spyOn(protectedNotes, 'open').mockImplementation(async (location, noteId) => {
      if (problem === 'damaged') throw new ProtectedNotesError('tampered');
      return { ...(await open(location, noteId)), isOlderCopy: true };
    });
    await openBankDetails();
    expect(snapshot().notice).toContain('Bank details');

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(snapshot().notice ?? '').not.toContain('Bank details');
  });

  it('drops the notice naming a note when another workspace is shown', async () => {
    const { controller, session, protectedNotes, snapshot, openBankDetails } =
      await startUnlockedWithBankDetails();
    vi.spyOn(protectedNotes, 'open').mockRejectedValue(new ProtectedNotesError('tampered'));
    await openBankDetails();

    await controller.execute({
      kind: 'switchWorkspace',
      workspaceId: session.workspaces()?.workspaces()[0]?.id ?? '',
    });

    await vi.waitFor(() => expect(snapshot().notice ?? '').not.toContain('Bank details'));
  });

  it('drops the notice that a protected note could not be saved', async () => {
    const { controller, protectedNotes, snapshot, openBankDetails } = await startUnlockedWithBankDetails();
    await openBankDetails();
    await controller.execute({ kind: 'toggleEditing' });
    controller.updateEditedText(snapshot().activeDocument?.canonicalKey ?? '', 'PIN 4821');
    const save = vi.spyOn(protectedNotes, 'save').mockRejectedValue(new Error('disk full'));
    await controller.execute({ kind: 'saveDocument' });
    expect(snapshot().notice).toContain('Bank details');

    controller.updateEditedText(snapshot().activeDocument?.canonicalKey ?? '', '');
    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(save).toHaveBeenCalled();
    expect(snapshot().notice ?? '').not.toContain('Bank details');
  });

  it('drops the question about a web link taken from a protected note', async () => {
    const { controller, snapshot, openBankDetails } = await startUnlockedWithBankDetails();
    await openBankDetails();
    await controller.openLink(
      { kind: 'external', href: 'https://example.com/account-4821' },
      snapshot().viewer.tabStrip.activeTab()?.location.canonicalKey ?? '',
    );
    expect(snapshot().externalLinkRequest).toBe('https://example.com/account-4821');

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(snapshot().externalLinkRequest).toBeUndefined();
  });

  it('drops any notice raised while the section was unlocked, such as one of a move', async () => {
    const { controller, snapshot, openBankDetails } = await startUnlockedWithBankDetails();
    await openBankDetails();
    controller.showNotice('notes.tree.saveFirst', { name: 'Bank details' });

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(snapshot().notice ?? '').not.toContain('Bank details');
  });

  it('keeps a notice when a section that stayed locked is left', async () => {
    const { controller, session, snapshot } = await startUnlockedWithBankDetails();
    await controller.execute({ kind: 'lockProtectedNotes' });
    controller.showNotice('protectedNotes.create.failed');
    const shown = snapshot().notice;
    const otherId = session.workspaces()?.workspaces()[0]?.id ?? '';

    await controller.execute({ kind: 'switchWorkspace', workspaceId: otherId });
    await vi.waitFor(() => expect(snapshot().protectedNotes).toBeUndefined());

    expect(snapshot().notice).toBe(shown);
  });

  it('names no note when a read of it fails after the section locked', async () => {
    const { controller, protectedNotes, snapshot, openBankDetails } = await startUnlockedWithBankDetails();
    let failRead: () => void = () => undefined;
    const read = vi
      .spyOn(protectedNotes, 'open')
      .mockImplementation(
        () =>
          new Promise((_resolve, reject) => (failRead = () => reject(new ProtectedNotesError('tampered')))),
      );
    const opening = openBankDetails();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    await controller.execute({ kind: 'lockProtectedNotes' });

    failRead();
    await opening;

    expect(snapshot().notice ?? '').not.toContain('Bank details');
  });

  it('opens no tab when a read of a note ends while the section is locking', async () => {
    const { controller, protectedNotes, snapshot, openBankDetails } = await startUnlockedWithBankDetails();
    const open = protectedNotes.open.bind(protectedNotes);
    let finishRead: () => void = () => undefined;
    const read = vi.spyOn(protectedNotes, 'open').mockImplementation(async (location, noteId) => {
      const opened = await open(location, noteId);
      await new Promise<void>((resolve) => (finishRead = resolve));
      return opened;
    });
    const opening = openBankDetails();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The status still answers unlocked until the lock's own read of it returns.
    vi.spyOn(protectedNotes, 'status').mockReturnValue(new Promise(() => undefined));
    const locking = controller.execute({ kind: 'lockProtectedNotes' });

    finishRead();
    await opening;

    expect(tabNamesOf(snapshot())).toEqual([]);
    void locking;
  });

  async function editingBankDetails() {
    const opened = await startUnlockedWithBankDetails();
    await opened.openBankDetails();
    await opened.controller.execute({ kind: 'toggleEditing' });
    const key = opened.snapshot().activeDocument?.canonicalKey ?? '';
    opened.controller.updateEditedText(key, 'PIN 4821');
    return { ...opened, key };
  }

  it('names no note when a save of it fails after the section locked', async () => {
    const { controller, protectedNotes, snapshot } = await editingBankDetails();
    let failSave: () => void = () => undefined;
    const write = vi
      .spyOn(protectedNotes, 'save')
      .mockImplementationOnce(
        () => new Promise((_resolve, reject) => (failSave = () => reject(new Error('disk full')))),
      );
    const saving = controller.execute({ kind: 'saveDocument' });
    await vi.waitFor(() => expect(write).toHaveBeenCalled());
    await protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(snapshot().activeDocument).toBeUndefined());

    failSave();
    await saving;

    expect(snapshot().notice ?? '').not.toContain('Bank details');
    expect(snapshot().notice).toBeDefined();
  });

  it('names no note when an export of it fails after the section locked', async () => {
    const { controller, documentExport, snapshot, openBankDetails } = await startUnlockedWithBankDetails();
    await openBankDetails();
    await vi.waitFor(() => expect(snapshot().activeDocument?.fileName).toBe('Bank details'));
    let failExport: () => void = () => undefined;
    vi.spyOn(documentExport, 'exportDocument').mockImplementation(
      () => new Promise((_resolve, reject) => (failExport = () => reject(new Error('disk full')))),
    );
    const exporting = controller.execute({ kind: 'saveExport', format: 'html', contents: '<p>x</p>' });
    await controller.execute({ kind: 'lockProtectedNotes' });

    failExport();
    await exporting;

    expect(snapshot().notice ?? '').not.toContain('Bank details');
  });

  it('drops the question about saving a note once the section locks from elsewhere', async () => {
    const { controller, protectedNotes, snapshot, key } = await editingBankDetails();
    vi.spyOn(protectedNotes, 'save').mockRejectedValue(new Error('disk full'));
    controller.closeTab(key);
    expect(snapshot().unsavedChanges?.fileNames).toEqual(['Bank details']);
    const shownWithoutTheTab: string[] = [];
    controller.subscribe((published) => {
      if (published.viewer.tabStrip.isOpen(key)) return;
      shownWithoutTheTab.push(published.activeDocument?.canonicalKey ?? '');
    });

    await protectedNotes.lock(JOURNAL);

    await vi.waitFor(() => expect(snapshot().unsavedChanges).toBeUndefined());
    expect(shownWithoutTheTab.length).toBeGreaterThan(0);
    expect(shownWithoutTheTab.filter((shown) => shown === key)).toEqual([]);
  });
});

describe('creating a protected note while the section locks', () => {
  it('lists and opens nothing of a note made as the section locks', async () => {
    const { controller, protectedNotes, snapshot } = await startUnlockedWithBankDetails();
    const list = protectedNotes.list.bind(protectedNotes);
    let finishListing: (() => void) | undefined;
    vi.spyOn(protectedNotes, 'list').mockImplementationOnce(async (location) => {
      const listed = await list(location);
      await new Promise<void>((resolve) => (finishListing = resolve));
      return listed;
    });
    const creating = controller.execute({ kind: 'createProtectedNote', title: 'Passport' });
    await vi.waitFor(() => expect(finishListing).toBeDefined());
    // The status still answers unlocked until the lock's own read of it returns.
    vi.spyOn(protectedNotes, 'status').mockReturnValue(new Promise(() => undefined));
    const locking = controller.execute({ kind: 'lockProtectedNotes' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    finishListing?.();
    await creating;

    // Nothing read after the lock began is listed or opened.
    expect(snapshot().protectedNotes?.notes.map((note) => note.title)).not.toContain('Passport');
    expect(tabNamesOf(snapshot())).toEqual([]);
    void locking;
  });
});

describe('a read of the section that ends after it locked', () => {
  it('does not show the section unlocked or its titles again', async () => {
    const { controller, protectedNotes, snapshot } = await startUnlockedWithBankDetails();
    await controller.execute({ kind: 'lockProtectedNotes' });
    const list = protectedNotes.list.bind(protectedNotes);
    let finishListing: (() => void) | undefined;
    vi.spyOn(protectedNotes, 'list').mockImplementationOnce(async (location) => {
      const listed = await list(location);
      await new Promise<void>((resolve) => (finishListing = resolve));
      return listed;
    });
    const unlocking = controller.execute({
      kind: 'unlockProtectedSection',
      password: PASSWORD,
      shouldRemember: false,
    });
    await vi.waitFor(() => expect(finishListing).toBeDefined());
    await protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(snapshot().protectedNotes?.state).toBe('locked'));

    finishListing?.();
    await unlocking;

    expect(snapshot().protectedNotes?.state).toBe('locked');
    expect(snapshot().protectedNotes?.notes).toEqual([]);
  });
});

describe('a lock that ends after another workspace is shown', () => {
  it('leaves what the other section shows as it is', async () => {
    const { controller, protectedNotes, snapshot } = await startUnlockedWithBankDetails();
    const lock = protectedNotes.lock.bind(protectedNotes);
    let finishLock: (() => void) | undefined;
    vi.spyOn(protectedNotes, 'lock').mockImplementationOnce(
      (location) => new Promise<void>((resolve) => (finishLock = () => resolve(lock(location)))),
    );
    const locking = controller.execute({ kind: 'lockProtectedNotes' });
    await vi.waitFor(() => expect(finishLock).toBeDefined());
    await protectedNotes.setUp(TRAVEL, PASSWORD);
    await protectedNotes.create(TRAVEL, { title: 'Passport', folder: '' });
    await controller.execute({
      kind: 'createWorkspace',
      name: 'Travel',
      kindId: 'notes',
      notesLocationPath: TRAVEL,
    });
    await vi.waitFor(() =>
      expect(snapshot().protectedNotes?.notes.map((note) => note.title)).toEqual(['Passport']),
    );
    controller.showNotice('notes.tree.saveFirst', { name: 'Passport' });

    finishLock?.();
    await locking;

    expect(snapshot().protectedNotes?.state).toBe('unlocked');
    expect(snapshot().protectedNotes?.notes.map((note) => note.title)).toEqual(['Passport']);
    expect(snapshot().notice).toContain('Passport');
  });
});

describe('an answer that arrives after another workspace is shown', () => {
  async function showTravel({
    controller,
    protectedNotes,
    snapshot,
  }: Awaited<ReturnType<typeof startUnlockedWithBankDetails>>) {
    await protectedNotes.setUp(TRAVEL, PASSWORD);
    await controller.execute({
      kind: 'createWorkspace',
      name: 'Travel',
      kindId: 'notes',
      notesLocationPath: TRAVEL,
    });
    await vi.waitFor(() => expect(snapshot().protectedNotes?.state).toBe('unlocked'));
  }

  it.each([
    ['are saved', true],
    ['cannot be saved', false],
  ])('says a section left during a lock stays unlocked, when its edits %s', async (_when, isSaved) => {
    const viewer = await startUnlockedWithBankDetails();
    let finishSaving: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'saveBeforeLock').mockImplementationOnce(
      () => new Promise((resolve) => (finishSaving = () => resolve(isSaved))),
    );
    // The app refuses to lock a section the window no longer shows.
    vi.spyOn(viewer.protectedNotes, 'lock').mockRejectedValue(new ProtectedNotesError('accessDenied'));
    vi.spyOn(viewer.protectedNotes, 'lockAll').mockRejectedValue(new Error('lock all failed'));
    const locking = viewer.controller.execute({ kind: 'lockProtectedNotes' });
    await vi.waitFor(() => expect(finishSaving).toBeDefined());
    await showTravel(viewer);

    finishSaving?.();
    await locking;

    expect(viewer.snapshot().protectedNotes?.state).toBe('unlocked');
    expect(viewer.snapshot().notice).toContain('so they stay unlocked');
  });

  it('says so too when a confirmed lock is refused because the section was left', async () => {
    const viewer = await startUnlockedWithBankDetails();
    vi.spyOn(viewer.protectedNotes, 'saveBeforeLock').mockResolvedValueOnce(false);
    await viewer.controller.execute({ kind: 'lockProtectedNotes' });
    let refuse: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'lock').mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => (refuse = () => reject(new ProtectedNotesError('accessDenied')))),
    );
    vi.spyOn(viewer.protectedNotes, 'lockAll').mockRejectedValue(new Error('lock all failed'));
    const confirming = viewer.controller.execute({ kind: 'confirmProtectedLock' });
    await vi.waitFor(() => expect(refuse).toBeDefined());
    await showTravel(viewer);

    refuse?.();
    await confirming;

    expect(viewer.snapshot().notice).toContain('so they stay unlocked');
  });

  it('asks on the shown section nothing about locking the one that was left', async () => {
    const viewer = await startUnlockedWithBankDetails();
    let failSaving: (() => void) | undefined;
    vi.spyOn(viewer.protectedNotes, 'saveBeforeLock').mockImplementationOnce(
      () => new Promise((resolve) => (failSaving = () => resolve(false))),
    );
    const locking = viewer.controller.execute({ kind: 'lockProtectedNotes' });
    await vi.waitFor(() => expect(failSaving).toBeDefined());
    await showTravel(viewer);

    failSaving?.();
    await locking;

    expect(viewer.snapshot().protectedNotes?.isAskingToLock).toBeUndefined();
  });

  it('drops a lock question already asked about the section that is left, and says it stays unlocked', async () => {
    const viewer = await startUnlockedWithBankDetails();
    vi.spyOn(viewer.protectedNotes, 'saveBeforeLock').mockResolvedValueOnce(false);
    await viewer.controller.execute({ kind: 'lockProtectedNotes' });
    expect(viewer.snapshot().protectedNotes?.isAskingToLock).toBe(true);

    await showTravel(viewer);

    expect(viewer.snapshot().protectedNotes?.isAskingToLock).toBeUndefined();
    expect(viewer.snapshot().notice).toContain('so they stay unlocked');
  });

  it.each(['an unlock that failed', 'a folder warning'])(
    'shows nothing of %s on the other section',
    async (answer) => {
      const viewer = await startUnlockedWithBankDetails();
      await viewer.controller.execute({ kind: 'lockProtectedNotes' });
      const { generation } = await viewer.protectedNotes.status(JOURNAL);
      let finish: (() => void) | undefined;
      vi.spyOn(viewer.protectedNotes, 'unlock').mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finish = () =>
              answer === 'a folder warning'
                ? resolve({ folderWarning: 'olderNotes', generation: generation + 1 })
                : reject(new ProtectedNotesError('wrongPassword'));
          }),
      );
      const unlocking = viewer.controller.execute({
        kind: 'unlockProtectedSection',
        password: PASSWORD,
        shouldRemember: false,
      });
      await vi.waitFor(() => expect(finish).toBeDefined());
      await showTravel(viewer);

      finish?.();
      await unlocking;

      expect(viewer.snapshot().protectedNotes?.unlockProblem).toBeUndefined();
      expect(viewer.snapshot().protectedNotes?.folderWarning).toBeUndefined();
    },
  );
});
