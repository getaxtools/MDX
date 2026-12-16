import { InjectionIgnoreList, ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { SHARED_RENDER_CACHE } from '@mdx/editor';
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
  type DocumentLocation,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ViewerApp from '../viewer/ViewerApp.svelte';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const BANK = 'E:\\Journal\\Bank.md';
const BANK_TEXT = '# Bank\n\nPIN 4821';
const GUIDE = 'E:\\Journal\\Guide.md';
const PASSWORD = 'correct horse battery';
const BANK_NOTE: DocumentLocation = {
  canonicalKey: BANK.toLowerCase(),
  displayPath: BANK,
  fileName: 'Bank.md',
};

async function startWithPlainNote() {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(JOURNAL, PASSWORD);
  await protectedNotes.lock(JOURNAL);
  protectedNotes.plainNotes.set(BANK, BANK_TEXT);
  let nextId = 0;
  const translator = createTranslator();
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles({ [BANK]: BANK_TEXT, [GUIDE]: '# Guide' }),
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
    translator,
    notesLocations: new InMemoryNotesLocations(),
    noteFiles: new InMemoryNoteFiles({ notes: [BANK] }),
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
  await controller.openDocuments([BANK]);
  return { controller, protectedNotes, session, snapshot, translator };
}

type ViewerWithPlainNote = Awaited<ReturnType<typeof startWithPlainNote>>;

/** Holds the next move until the returned call lets the real one run, or fails it. */
function holdTheMove(protectedNotes: InMemoryProtectedNotes) {
  const moveIn = protectedNotes.moveIn.bind(protectedNotes);
  let finish: ((failure?: ProtectedNotesError) => void) | undefined;
  const calls = vi.spyOn(protectedNotes, 'moveIn').mockImplementation(
    (location, move) =>
      new Promise((resolve, reject) => {
        finish = (failure) => (failure ? reject(failure) : resolve(moveIn(location, move)));
      }),
  );
  const finishMove = async (failure?: ProtectedNotesError) => {
    await vi.waitFor(() => expect(finish).toBeDefined());
    finish?.(failure);
  };
  return { calls, finishMove };
}

async function startMove(controller: ViewerController) {
  await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
  return { moving: controller.execute({ kind: 'confirmProtectedMoveIn' }) };
}

const tabPathsOf = (snapshot: ViewerSnapshot) =>
  snapshot.viewer.tabStrip.tabs().map((tab) => tab.location.displayPath);
const protectedTitlesOf = (snapshot: ViewerSnapshot) =>
  snapshot.protectedNotes?.notes.map((note) => note.title);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('moving a plain note into Protected Notes', () => {
  it('move in', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    const treeRevision = snapshot().notes?.revision ?? 0;

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    await controller.execute({ kind: 'confirmProtectedMoveIn' });

    expect(protectedTitlesOf(snapshot())).toEqual(['Bank']);
    expect(protectedNotes.plainNotes.has(BANK)).toBe(false);
    expect(tabPathsOf(snapshot())).toEqual([]);
    expect(snapshot().notes?.revision).toBeGreaterThan(treeRevision);
    expect(snapshot().protectedNotes?.movingIn).toBeUndefined();
  });

  it('asks first, naming the note', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });

    expect(snapshot().protectedNotes?.movingIn).toBe('Bank.md');
    expect(protectedNotes.plainNotes.get(BANK)).toBe(BANK_TEXT);
  });

  it('cancel leaves the note plain and open', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    await controller.execute({ kind: 'cancelProtectedMoveIn' });

    expect(snapshot().protectedNotes?.movingIn).toBeUndefined();
    expect(protectedNotes.plainNotes.get(BANK)).toBe(BANK_TEXT);
    expect(tabPathsOf(snapshot())).toEqual([BANK]);
    expect(protectedTitlesOf(snapshot())).toEqual([]);
  });

  it('a note with unsaved changes is not moved and the user is asked to save it', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    controller.updateEditedText(BANK_NOTE.canonicalKey, '# Bank\n\nPIN 0000');

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });

    expect(snapshot().protectedNotes?.movingIn).toBeUndefined();
    expect(snapshot().notice).toBe('Save Bank before you rename or move it.');
    expect(protectedNotes.plainNotes.get(BANK)).toBe(BANK_TEXT);
  });

  it('a note changed while it moved stays plain and the user is told', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockRejectedValue(new ProtectedNotesError('plainNoteChanged'));

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    await controller.execute({ kind: 'confirmProtectedMoveIn' });

    expect(snapshot().notice).toBe(
      'Bank.md changed while it was being moved, so it was left as it is and not protected. Try moving it again.',
    );
    expect(protectedTitlesOf(snapshot())).toEqual([]);
  });

  it('a plain file that could not be deleted is named, so the user can delete it', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockResolvedValue({ noteId: 'n1', isPlainCopyKept: true });

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    await controller.execute({ kind: 'confirmProtectedMoveIn' });

    expect(snapshot().notice).toBe(
      `Bank.md is now protected, but its plain file could not be deleted. Delete ${BANK} yourself, or it stays readable.`,
    );
  });

  it('a plain file left behind is still named when the section cannot be read again after the move', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockResolvedValue({ noteId: 'n1', isPlainCopyKept: true });
    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    vi.spyOn(protectedNotes, 'list').mockRejectedValue(new ProtectedNotesError('locked'));

    await controller.execute({ kind: 'confirmProtectedMoveIn' });

    expect(snapshot().notice).toBe(
      `Bank.md is now protected, but its plain file could not be deleted. Delete ${BANK} yourself, or it stays readable.`,
    );
  });

  it('the moved note leaves recent files and favourites', async () => {
    const { controller, snapshot } = await startWithPlainNote();
    await controller.execute({ kind: 'toggleFavourite' });
    expect(snapshot().viewer.recentFiles.has(BANK_NOTE.canonicalKey)).toBe(true);
    expect(snapshot().viewer.favourites.isFavourite(BANK_NOTE.canonicalKey)).toBe(true);

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    await controller.execute({ kind: 'confirmProtectedMoveIn' });

    expect(snapshot().viewer.recentFiles.has(BANK_NOTE.canonicalKey)).toBe(false);
    expect(snapshot().viewer.favourites.isFavourite(BANK_NOTE.canonicalKey)).toBe(false);
  });

  it('the moved note leaves its word goal, ignored warnings and reopenable tabs', async () => {
    const { controller, session, snapshot } = await startWithPlainNote();
    const key = BANK_NOTE.canonicalKey;
    session.updateWordGoals((wordGoals) => ({ ...wordGoals, [key]: 500 }));
    session.updateInjectionIgnoreList(() =>
      InjectionIgnoreList.fromSaved([
        {
          ruleId: 'char-zero-width',
          documentKey: key,
          scope: 'ruleInDocument',
          evidenceHash: '',
          createdAt: 1,
        },
      ]),
    );
    session.updateTabs((tabStrip) => tabStrip.close(key));

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    await controller.execute({ kind: 'confirmProtectedMoveIn' });

    expect(session.currentState().wordGoals).toEqual({});
    expect(session.currentState().injectionIgnoreList.isEmpty()).toBe(true);
    expect(tabPathsOf(snapshot())).toEqual([]);
    session.updateTabs((tabStrip) => tabStrip.reopenLastClosed());
    expect(tabPathsOf(snapshot())).toEqual([]);
  });

  it('the rendered parts of the moved note are forgotten, even with its tab already closed', async () => {
    const { controller, session } = await startWithPlainNote();
    session.updateTabs((tabStrip) => tabStrip.close(BANK_NOTE.canonicalKey));
    SHARED_RENDER_CACHE.set(`table:${BANK_NOTE.canonicalKey}:| PIN 4821 |`, '<td>PIN 4821</td>');
    SHARED_RENDER_CACHE.set('formula:true:4821', '<math>4821</math>');
    SHARED_RENDER_CACHE.set('diagram:mermaid:graph TD; PIN-->4821', '<svg>4821</svg>');

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    await controller.execute({ kind: 'confirmProtectedMoveIn' });

    expect(SHARED_RENDER_CACHE.holdsText('4821')).toBe(false);
  });

  it('the question closes as soon as the move starts, so it cannot be cancelled halfway', async () => {
    const { controller, protectedNotes, session, snapshot } = await startWithPlainNote();
    session.updateTabs((tabStrip) => tabStrip.close(BANK_NOTE.canonicalKey));
    let finishMove: (() => void) | undefined;
    vi.spyOn(protectedNotes, 'moveIn').mockImplementation(
      () =>
        new Promise((resolve) => {
          finishMove = () => resolve({ noteId: 'n1', isPlainCopyKept: false });
        }),
    );
    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });

    const moving = controller.execute({ kind: 'confirmProtectedMoveIn' });
    await vi.waitFor(() => expect(finishMove).toBeDefined());

    expect(snapshot().protectedNotes?.movingIn).toBeUndefined();
    finishMove?.();
    await moving;
  });

  it('a move that fails for another reason says so and keeps the note plain', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockRejectedValue(new ProtectedNotesError('accessDenied'));

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    await controller.execute({ kind: 'confirmProtectedMoveIn' });

    expect(snapshot().notice).toBe(
      'Bank.md could not be moved into Protected Notes. It is still a plain note.',
    );
    expect(protectedNotes.plainNotes.get(BANK)).toBe(BANK_TEXT);
  });

  it('the warning about remaining copies is shown before anything moves, with Cancel first', async () => {
    const { controller, protectedNotes, translator } = await startWithPlainNote();
    render(ViewerApp, {
      controller,
      translator,
      platform: 'windows',
      appInfo: { version: '1.0.0', dataFolder: String.raw`C:\Data` },
    });

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    const warning = await screen.findByRole('alertdialog', { name: 'Move Bank.md into Protected Notes?' });

    expect(warning.textContent).toMatch(/cloud version history, backups/);
    expect(warning.textContent).toMatch(/the disk itself/);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Cancel'));
    expect(protectedNotes.plainNotes.get(BANK)).toBe(BANK_TEXT);
    await userEvent.click(screen.getByRole('button', { name: 'Move and Delete Plain File' }));
    await waitFor(() => expect(protectedNotes.plainNotes.has(BANK)).toBe(false));
  });

  it('nothing is asked while the section is locked', async () => {
    const { controller, snapshot } = await startWithPlainNote();
    await controller.execute({ kind: 'lockProtectedNotes' });

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });

    expect(snapshot().protectedNotes?.movingIn).toBeUndefined();
  });

  it('a question still open is dropped when the section locks', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });

    await controller.execute({ kind: 'lockProtectedNotes' });
    await controller.execute({ kind: 'confirmProtectedMoveIn' });

    expect(snapshot().protectedNotes?.movingIn).toBeUndefined();
    expect(protectedNotes.plainNotes.get(BANK)).toBe(BANK_TEXT);
  });

  it('a note cannot be opened while it moves', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    const { finishMove } = holdTheMove(protectedNotes);
    const { moving } = await startMove(controller);

    await controller.openDocuments([BANK]);
    const refusal = snapshot().notice;
    const tabsWhileMoving = tabPathsOf(snapshot());
    await finishMove();
    await moving;

    expect(refusal).toBe(`${BANK} is being moved. Wait for the move to finish.`);
    expect(tabsWhileMoving).toEqual([]);
    expect(tabPathsOf(snapshot())).toEqual([]);
  });

  it('a tab of the note reopened while it moves is closed once it has moved', async () => {
    const { controller, protectedNotes, session, snapshot } = await startWithPlainNote();
    const { finishMove } = holdTheMove(protectedNotes);
    const { moving } = await startMove(controller);

    await controller.execute({ kind: 'reopenClosedTab' });
    await finishMove();
    await moving;

    expect(tabPathsOf(snapshot())).toEqual([]);
    session.updateTabs((tabStrip) => tabStrip.reopenLastClosed());
    expect(tabPathsOf(snapshot())).toEqual([]);
  });

  it('nothing more is asked or moved while a move is still running', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    const { calls, finishMove } = holdTheMove(protectedNotes);
    const { moving } = await startMove(controller);

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });
    const askedAgain = snapshot().protectedNotes?.movingIn;
    const second = controller.execute({ kind: 'confirmProtectedMoveIn' });
    await finishMove();
    await Promise.all([moving, second]);

    expect(askedAgain).toBeUndefined();
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('another note can be moved once the earlier move is over', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockRejectedValueOnce(new ProtectedNotesError('accessDenied'));
    await (
      await startMove(controller)
    ).moving;

    await controller.execute({ kind: 'showProtectedMoveIn', note: BANK_NOTE });

    expect(snapshot().protectedNotes?.movingIn).toBe('Bank.md');
  });

  it('a note that could not be moved gets its tab back and can be opened again', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockRejectedValue(new ProtectedNotesError('accessDenied'));

    await (
      await startMove(controller)
    ).moving;

    expect(tabPathsOf(snapshot())).toEqual([BANK]);
    expect(snapshot().notice).toBe(
      'Bank.md could not be moved into Protected Notes. It is still a plain note.',
    );
  });

  it('a note that had no tab gets none when it could not be moved', async () => {
    const { controller, protectedNotes, session, snapshot } = await startWithPlainNote();
    session.updateTabs((tabStrip) => tabStrip.close(BANK_NOTE.canonicalKey));
    vi.spyOn(protectedNotes, 'moveIn').mockRejectedValue(new ProtectedNotesError('accessDenied'));

    await (
      await startMove(controller)
    ).moving;

    expect(tabPathsOf(snapshot())).toEqual([]);
  });

  it('a note moved after the workspace was switched leaves the lists of the workspace it was in', async () => {
    const { controller, protectedNotes, session } = await startWithPlainNote();
    const journalId = session.shownWorkspace()?.id ?? '';
    await controller.execute({ kind: 'toggleFavourite' });
    const { finishMove } = holdTheMove(protectedNotes);
    const { moving } = await startMove(controller);

    await controller.execute({ kind: 'switchWorkspace', workspaceId: 'default' });
    await finishMove();
    await moving;
    await controller.execute({ kind: 'switchWorkspace', workspaceId: journalId });

    const { recentFiles, favourites } = session.currentState();
    expect(session.shownWorkspace()?.id).toBe(journalId);
    expect(recentFiles.has(BANK_NOTE.canonicalKey)).toBe(false);
    expect(favourites.isFavourite(BANK_NOTE.canonicalKey)).toBe(false);
  });

  it('a section locked while the note moves still leaves nothing naming the plain note', async () => {
    const { controller, protectedNotes, session, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockImplementation(async () => {
      await controller.execute({ kind: 'lockProtectedNotes' });
      return { noteId: 'n1', isPlainCopyKept: false };
    });

    await (
      await startMove(controller)
    ).moving;

    expect(snapshot().protectedNotes?.state).toBe('locked');
    expect(protectedTitlesOf(snapshot())).toEqual([]);
    expect(session.currentState().recentFiles.has(BANK_NOTE.canonicalKey)).toBe(false);
    expect(tabPathsOf(snapshot())).toEqual([]);
  });

  it('a stopped move that left its protected copy says so and lists the copy', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockImplementation(async () => {
      await protectedNotes.create(JOURNAL, { title: 'Bank', folder: '' });
      throw new ProtectedNotesError('plainNoteChangedCopyKept');
    });

    await (
      await startMove(controller)
    ).moving;

    expect(snapshot().notice).toBe(
      'Bank.md changed while it was being moved, so it was left as it is. An older protected copy of it could not be removed and stays in Protected Notes.',
    );
    expect(protectedTitlesOf(snapshot())).toEqual(['Bank']);
    expect(tabPathsOf(snapshot())).toEqual([BANK]);
  });

  it('the user is told when another workspace may still list the moved note', async () => {
    const { controller, session, snapshot } = await startWithPlainNote();
    vi.spyOn(session, 'forgetDocument').mockRejectedValue(new Error('disk full'));

    await (
      await startMove(controller)
    ).moving;

    expect(snapshot().notice).toBe(
      'Bank.md is now protected, but a workspace could not be updated and may still list the plain file.',
    );
    expect(protectedTitlesOf(snapshot())).toEqual(['Bank']);
  });

  it('going back after a move does not return to the moved note', async () => {
    const { controller, snapshot } = await startWithPlainNote();
    await controller.openDocuments([GUIDE]);

    await (
      await startMove(controller)
    ).moving;
    await controller.execute({ kind: 'goBack' });

    expect(tabPathsOf(snapshot())).toEqual([GUIDE]);
    expect(snapshot().notice).toBeUndefined();
  });

  it('a note open in another window is not moved and the user is told to close it there', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockRejectedValue(new ProtectedNotesError('noteOpenElsewhere'));

    await (
      await startMove(controller)
    ).moving;

    expect(snapshot().notice).toBe(
      'Bank.md is open in another window, so it was not moved. Close it there, then try again.',
    );
    expect(tabPathsOf(snapshot())).toEqual([BANK]);
  });

  it('the user is told when the search index may still hold the moved note', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockResolvedValue({
      noteId: 'n1',
      isPlainCopyKept: false,
      isIndexCopyKept: true,
    });

    await (
      await startMove(controller)
    ).moving;

    expect(snapshot().notice).toBe(
      'Bank.md is now protected, but the search index could not be rewritten and may still hold its words.',
    );
  });

  it('the user is told of both when neither the index nor a workspace could be cleared', async () => {
    const { controller, protectedNotes, session, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockResolvedValue({
      noteId: 'n1',
      isPlainCopyKept: false,
      isIndexCopyKept: true,
    });
    vi.spyOn(session, 'forgetDocument').mockRejectedValue(new Error('disk full'));

    await (
      await startMove(controller)
    ).moving;

    expect(snapshot().notice).toBe(
      'Bank.md is now protected, but a workspace may still list the plain file and the search index may still hold its words.',
    );
    controller.dismissNotice();
    expect(snapshot().notice).toBeUndefined();
  });
});

describe('a move in that ends after the section locked', () => {
  it('names no note when it reports what was left behind', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    let finish: () => void = () => undefined;
    const moveIn = vi
      .spyOn(protectedNotes, 'moveIn')
      .mockImplementation(
        () =>
          new Promise(
            (resolve) =>
              (finish = () => resolve({ noteId: 'n1', isPlainCopyKept: false, isIndexCopyKept: true })),
          ),
      );
    const { moving } = await startMove(controller);
    await vi.waitFor(() => expect(moveIn).toHaveBeenCalled());
    await protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(snapshot().protectedNotes?.state).toBe('locked'));

    finish();
    await moving;

    expect(snapshot().notice ?? '').not.toContain('Bank');
    expect(snapshot().notice).toBeDefined();
  });

  it.each([
    {
      leftBehind: 'the plain file',
      end: () => Promise.resolve({ noteId: 'n1', isPlainCopyKept: true }),
      notice:
        'A move could not remove a plain copy of a note. Delete it from the notes folder, or it stays readable.',
    },
    {
      leftBehind: 'a protected copy',
      end: () => Promise.reject(new ProtectedNotesError('plainNoteChangedCopyKept')),
      notice: 'A move could not remove a protected copy of a note. It stays in Protected Notes.',
    },
  ])('still says that $leftBehind was left behind', async ({ end, notice }) => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    let finish: () => void = () => undefined;
    const moveIn = vi
      .spyOn(protectedNotes, 'moveIn')
      .mockImplementation(() => new Promise((resolve) => (finish = () => resolve(end()))));
    const { moving } = await startMove(controller);
    await vi.waitFor(() => expect(moveIn).toHaveBeenCalled());
    await protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(snapshot().protectedNotes?.state).toBe('locked'));

    finish();
    await moving;

    expect(snapshot().notice).toBe(notice);
  });

  it.each([
    {
      leftBehind: 'words in the search index',
      isIndexCopyKept: true,
      areListsKept: false,
      notice:
        'A note was moved into Protected Notes, but the search index could not be rewritten and may still hold its words.',
    },
    {
      leftBehind: 'the file name in a workspace',
      isIndexCopyKept: false,
      areListsKept: true,
      notice:
        'A note was moved into Protected Notes, but a workspace could not be updated and may still list its file name.',
    },
    {
      leftBehind: 'both the words and the file name',
      isIndexCopyKept: true,
      areListsKept: true,
      notice:
        'A note was moved into Protected Notes, but a workspace may still list its file name and the search index may still hold its words.',
    },
  ])('still says that $leftBehind may remain', async ({ isIndexCopyKept, areListsKept, notice }) => {
    const { controller, protectedNotes, session, snapshot } = await startWithPlainNote();
    if (areListsKept) vi.spyOn(session, 'forgetDocument').mockRejectedValue(new Error('disk full'));
    let finish: () => void = () => undefined;
    const moveIn = vi
      .spyOn(protectedNotes, 'moveIn')
      .mockImplementation(
        () =>
          new Promise(
            (resolve) => (finish = () => resolve({ noteId: 'n1', isPlainCopyKept: false, isIndexCopyKept })),
          ),
      );
    const { moving } = await startMove(controller);
    await vi.waitFor(() => expect(moveIn).toHaveBeenCalled());
    await controller.execute({ kind: 'lockProtectedNotes' });

    finish();
    await moving;

    expect(snapshot().notice).toBe(notice);
  });
});

const PLAIN_COPY_LEFT =
  'A move could not remove a plain copy of a note. Delete it from the notes folder, or it stays readable.';

async function moveLeavingThePlainFile() {
  const viewer = await startWithPlainNote();
  vi.spyOn(viewer.protectedNotes, 'moveIn').mockResolvedValue({ noteId: 'n1', isPlainCopyKept: true });
  return viewer;
}

describe('a copy notice still shown when the section locks or is left', () => {
  it('says without a name that a plain copy was left when the section locks during the move', async () => {
    const { controller, session, snapshot } = await moveLeavingThePlainFile();
    let finish: () => void = () => undefined;
    const forget = vi
      .spyOn(session, 'forgetDocument')
      .mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const { moving } = await startMove(controller);
    await vi.waitFor(() => expect(forget).toHaveBeenCalled());

    await controller.execute({ kind: 'lockProtectedNotes' });
    finish();
    await moving;

    expect(snapshot().protectedNotes?.state).toBe('locked');
    expect(snapshot().notice).toBe(PLAIN_COPY_LEFT);
  });

  it('says without a name that a plain copy was left when the user locks after the move', async () => {
    const { controller, snapshot } = await moveLeavingThePlainFile();
    await (
      await startMove(controller)
    ).moving;

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(snapshot().protectedNotes?.state).toBe('locked');
    expect(snapshot().notice).toBe(PLAIN_COPY_LEFT);
  });

  it('says without a name that a plain copy was left when the section is left after the move', async () => {
    const { controller, snapshot } = await moveLeavingThePlainFile();
    await (
      await startMove(controller)
    ).moving;

    await controller.execute({ kind: 'switchWorkspace', workspaceId: 'default' });

    await vi.waitFor(() => expect(snapshot().notice).toBe(PLAIN_COPY_LEFT));
  });

  it('says without a name that words may remain when the user locks after the move', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockResolvedValue({
      noteId: 'n1',
      isPlainCopyKept: false,
      isIndexCopyKept: true,
    });
    await (
      await startMove(controller)
    ).moving;

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(snapshot().notice).toBe(
      'A note was moved into Protected Notes, but the search index could not be rewritten and may still hold its words.',
    );
  });

  it('does not bring back a copy notice the user had dismissed', async () => {
    const { controller, snapshot } = await moveLeavingThePlainFile();
    await (
      await startMove(controller)
    ).moving;
    controller.dismissNotice();

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(snapshot().notice).toBeUndefined();
  });

  it('only takes away a notice naming a note when no copy was left behind', async () => {
    const { controller, protectedNotes, snapshot } = await startWithPlainNote();
    vi.spyOn(protectedNotes, 'moveIn').mockRejectedValue(new ProtectedNotesError('accessDenied'));
    await (
      await startMove(controller)
    ).moving;

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(snapshot().notice).toBeUndefined();
  });
});

describe('a copy warning another notice takes the place of', () => {
  const PLAIN_FILE_NAMED = `Bank.md is now protected, but its plain file could not be deleted. Delete ${BANK} yourself, or it stays readable.`;

  async function moveThenShow(key: Parameters<ViewerController['showNotice']>[0]) {
    const viewer = await moveLeavingThePlainFile();
    await (
      await startMove(viewer.controller)
    ).moving;
    viewer.controller.showNotice(key);
    return viewer;
  }

  async function editAProtectedNoteThatCannotBeSaved({
    controller,
    protectedNotes,
    session,
  }: Awaited<ReturnType<typeof startWithPlainNote>>) {
    await controller.execute({ kind: 'createProtectedNote', title: 'Secrets' });
    const key = session.currentState().tabStrip.activeTab()?.location.canonicalKey ?? '';
    controller.updateEditedText(key, 'PUK 1234');
    vi.spyOn(protectedNotes, 'save').mockRejectedValue(new Error('disk full'));
  }

  it('tells again of a plain copy left once the lost edits notice is dismissed', async () => {
    const viewer = await moveLeavingThePlainFile();
    const { controller, snapshot } = viewer;
    await editAProtectedNoteThatCannotBeSaved(viewer);
    await (
      await startMove(controller)
    ).moving;
    await controller.execute({ kind: 'lockProtectedNotes' });

    await controller.execute({ kind: 'confirmProtectedLock' });

    expect(snapshot().notice).toBe(
      'Some edits to protected notes could not be saved before the section locked.',
    );
    controller.dismissNotice();
    expect(snapshot().notice).toBe(PLAIN_COPY_LEFT);
    controller.dismissNotice();
    expect(snapshot().notice).toBeUndefined();
  });

  it('tells again of a plain copy left once the left unlocked notice is dismissed', async () => {
    const { controller, protectedNotes, snapshot } = await moveLeavingThePlainFile();
    await (
      await startMove(controller)
    ).moving;
    vi.spyOn(protectedNotes, 'saveBeforeLock').mockResolvedValue(false);
    await controller.execute({ kind: 'lockProtectedNotes' });

    await controller.execute({ kind: 'switchWorkspace', workspaceId: 'default' });

    await vi.waitFor(() => expect(snapshot().notice).toContain('so they stay unlocked'));
    controller.dismissNotice();
    expect(snapshot().notice).toBe(PLAIN_COPY_LEFT);
  });

  it('names the plain file again once a later notice is dismissed while still unlocked', async () => {
    const { controller, snapshot } = await moveThenShow('protectedNotes.search.failed');

    controller.dismissNotice();

    expect(snapshot().notice).toBe(PLAIN_FILE_NAMED);
  });

  it('names nothing when it returns after a lock that happened while another notice hid it', async () => {
    const { controller, snapshot } = await moveThenShow('protectedNotes.search.failed');
    await controller.execute({ kind: 'lockProtectedNotes' });

    controller.dismissNotice();

    expect(snapshot().notice).toBe(PLAIN_COPY_LEFT);
  });

  it('takes the place of a later notice that a lock takes away for naming something', async () => {
    const { controller, snapshot } = await moveLeavingThePlainFile();
    await (
      await startMove(controller)
    ).moving;
    controller.showNotice('notes.tree.saveFirst', { name: 'Secrets' });

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(snapshot().notice).toBe(PLAIN_COPY_LEFT);
  });

  it('never returns once the user dismissed it', async () => {
    const { controller, snapshot } = await moveLeavingThePlainFile();
    await (
      await startMove(controller)
    ).moving;
    controller.dismissNotice();
    controller.showNotice('protectedNotes.search.failed');
    await controller.execute({ kind: 'lockProtectedNotes' });

    controller.dismissNotice();

    expect(snapshot().notice).toBeUndefined();
  });
});

describe('a lock this window learns of from a read, before it is announced', () => {
  /** Locks the section the way only the next read shows, then causes that read. */
  async function readLearnsOfALock({ controller, protectedNotes }: ViewerWithPlainNote) {
    vi.spyOn(protectedNotes, 'status').mockResolvedValue({
      isSetUp: true,
      isUnlocked: false,
      canUnlockOnThisPc: false,
      isReencrypting: false,
      generation: 1_000,
    });
    await controller.execute({ kind: 'forgetProtectedOnThisPc' });
  }

  it('names nothing in a plain copy warning another notice hid', async () => {
    const viewer = await moveLeavingThePlainFile();
    const { controller, snapshot } = viewer;
    await (
      await startMove(controller)
    ).moving;
    controller.showNotice('protectedNotes.search.failed');
    await readLearnsOfALock(viewer);
    expect(snapshot().protectedNotes?.state).toBe('locked');

    controller.dismissNotice();

    expect(snapshot().notice).toBe(PLAIN_COPY_LEFT);
  });

  it('names nothing when a move then ends and leaves the plain file', async () => {
    const viewer = await startWithPlainNote();
    const { controller, protectedNotes, snapshot } = viewer;
    let finish: () => void = () => undefined;
    const moveIn = vi
      .spyOn(protectedNotes, 'moveIn')
      .mockImplementation(
        () => new Promise((resolve) => (finish = () => resolve({ noteId: 'n1', isPlainCopyKept: true }))),
      );
    const { moving } = await startMove(controller);
    await vi.waitFor(() => expect(moveIn).toHaveBeenCalled());
    await readLearnsOfALock(viewer);

    finish();
    await moving;

    expect(snapshot().notice).toBe(PLAIN_COPY_LEFT);
  });
});
