import { ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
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
const PASSWORD = 'correct horse battery';

async function startWithProtectedNote() {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(JOURNAL, PASSWORD);
  protectedNotes.plainNotes.set(BANK, BANK_TEXT);
  const { noteId } = await protectedNotes.moveIn(JOURNAL, {
    notePath: BANK,
    intoFolder: '',
    isConfirmed: true,
  });
  await protectedNotes.lock(JOURNAL);
  let nextId = 0;
  const translator = createTranslator();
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
    translator,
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
  await controller.execute({ kind: 'openProtectedNote', noteId });
  const noteKey = snapshot().protectedNotes?.notes[0]?.canonicalKey ?? '';
  return { controller, protectedNotes, snapshot, translator, noteId, noteKey };
}

const tabNamesOf = (snapshot: ViewerSnapshot) =>
  snapshot.viewer.tabStrip.tabs().map((tab) => tab.location.fileName);
const protectedTitlesOf = (snapshot: ViewerSnapshot) =>
  snapshot.protectedNotes?.notes.map((note) => note.title);

/** Holds the next move until the returned call lets the real one run. */
function holdTheMove(protectedNotes: InMemoryProtectedNotes) {
  const moveOut = protectedNotes.moveOut.bind(protectedNotes);
  let finish: (() => void) | undefined;
  const calls = vi.spyOn(protectedNotes, 'moveOut').mockImplementation(
    (location, move) =>
      new Promise((resolve) => {
        finish = () => resolve(moveOut(location, move));
      }),
  );
  const finishMove = async () => {
    await vi.waitFor(() => expect(finish).toBeDefined());
    finish?.();
  };
  return { calls, finishMove };
}

async function startMove(controller: ViewerController, noteId: string) {
  await controller.execute({ kind: 'showProtectedMoveOut', noteId });
  return { moving: controller.execute({ kind: 'confirmProtectedMoveOut' }) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('moving a protected note out of Protected Notes', () => {
  it('move out after confirmation', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    const treeRevision = snapshot().notes?.revision ?? 0;

    await controller.execute({ kind: 'showProtectedMoveOut', noteId });
    await controller.execute({ kind: 'confirmProtectedMoveOut' });

    expect(protectedNotes.plainNotes.get(BANK)).toBe(BANK_TEXT);
    expect(protectedTitlesOf(snapshot())).toEqual([]);
    expect(tabNamesOf(snapshot())).toEqual([]);
    expect(snapshot().notes?.revision).toBeGreaterThan(treeRevision);
    expect(snapshot().protectedNotes?.movingOut).toBeUndefined();
  });

  it('asks first, naming the note', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();

    await controller.execute({ kind: 'showProtectedMoveOut', noteId });

    expect(snapshot().protectedNotes?.movingOut).toBe('Bank');
    expect(protectedNotes.plainNotes.has(BANK)).toBe(false);
  });

  it('cancel leaves the note protected and open', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();

    await controller.execute({ kind: 'showProtectedMoveOut', noteId });
    await controller.execute({ kind: 'cancelProtectedMoveOut' });

    expect(snapshot().protectedNotes?.movingOut).toBeUndefined();
    expect(protectedNotes.plainNotes.has(BANK)).toBe(false);
    expect(protectedTitlesOf(snapshot())).toEqual(['Bank']);
    expect(tabNamesOf(snapshot())).toHaveLength(1);
  });

  it('a protected note with unsaved changes is not moved and the user is asked to save it', async () => {
    const { controller, protectedNotes, snapshot, noteId, noteKey } = await startWithProtectedNote();
    controller.updateEditedText(noteKey, '# Bank\n\nPIN 0000');

    await controller.execute({ kind: 'showProtectedMoveOut', noteId });

    expect(snapshot().protectedNotes?.movingOut).toBeUndefined();
    expect(snapshot().notice).toBe('Save Bank before you rename or move it.');
    expect(protectedNotes.plainNotes.has(BANK)).toBe(false);
  });

  it('a move out that fails says so and keeps the note protected', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    vi.spyOn(protectedNotes, 'moveOut').mockRejectedValue(new ProtectedNotesError('accessDenied'));

    await controller.execute({ kind: 'showProtectedMoveOut', noteId });
    await controller.execute({ kind: 'confirmProtectedMoveOut' });

    expect(snapshot().notice).toBe('Bank could not be moved out of Protected Notes. It is still protected.');
    expect(protectedTitlesOf(snapshot())).toEqual(['Bank']);
  });

  it('the rendered parts of the moved note are forgotten with its tab', async () => {
    const { controller, noteId, noteKey } = await startWithProtectedNote();
    SHARED_RENDER_CACHE.set(`table:${noteKey}:| PIN 4821 |`, '<td>PIN 4821</td>');

    await controller.execute({ kind: 'showProtectedMoveOut', noteId });
    await controller.execute({ kind: 'confirmProtectedMoveOut' });

    expect(SHARED_RENDER_CACHE.holdsText('4821')).toBe(false);
  });

  it('the warning says the note will not be encrypted, with Cancel first', async () => {
    const { controller, protectedNotes, translator, noteId } = await startWithProtectedNote();
    render(ViewerApp, {
      controller,
      translator,
      platform: 'windows',
      appInfo: { version: '1.0.0', dataFolder: String.raw`C:\Data` },
    });

    await controller.execute({ kind: 'showProtectedMoveOut', noteId });
    const warning = await screen.findByRole('alertdialog', { name: 'Move Bank out of Protected Notes?' });

    expect(warning.textContent).toMatch(/not encrypted/);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Cancel'));
    expect(protectedNotes.plainNotes.has(BANK)).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Move Out' }));
    await waitFor(() => expect(protectedNotes.plainNotes.get(BANK)).toBe(BANK_TEXT));
  });

  it('a question still open is dropped when the section locks', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    await controller.execute({ kind: 'showProtectedMoveOut', noteId });

    await controller.execute({ kind: 'lockProtectedNotes' });
    await controller.execute({ kind: 'confirmProtectedMoveOut' });

    expect(snapshot().protectedNotes?.movingOut).toBeUndefined();
    expect(protectedNotes.plainNotes.has(BANK)).toBe(false);
  });

  it('the note cannot be opened while it moves out', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    const { finishMove } = holdTheMove(protectedNotes);
    const { moving } = await startMove(controller, noteId);
    await vi.waitFor(() => expect(tabNamesOf(snapshot())).toEqual([]));

    await controller.execute({ kind: 'openProtectedNote', noteId });
    const refusal = snapshot().notice;
    const tabsWhileMoving = tabNamesOf(snapshot());
    await finishMove();
    await moving;

    expect(refusal).toBe('Bank is being moved out of Protected Notes. Wait for the move to finish.');
    expect(tabsWhileMoving).toEqual([]);
    expect(tabNamesOf(snapshot())).toEqual([]);
  });

  it('nothing more is asked or moved out while a move is still running', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    const { calls, finishMove } = holdTheMove(protectedNotes);
    const { moving } = await startMove(controller, noteId);

    await controller.execute({ kind: 'showProtectedMoveOut', noteId });
    const askedAgain = snapshot().protectedNotes?.movingOut;
    const second = controller.execute({ kind: 'confirmProtectedMoveOut' });
    await finishMove();
    await Promise.all([moving, second]);

    expect(askedAgain).toBeUndefined();
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('a note another window could not save is not moved out', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    vi.spyOn(protectedNotes, 'saveBeforeLock').mockResolvedValue(false);
    const moveOut = vi.spyOn(protectedNotes, 'moveOut');

    await (
      await startMove(controller, noteId)
    ).moving;

    expect(moveOut).not.toHaveBeenCalled();
    expect(snapshot().notice).toBe(
      'Bank was not moved: another window could not save its edits of protected notes.',
    );
    expect(tabNamesOf(snapshot())).toHaveLength(1);
  });

  it('edits in other windows are saved before the note is read to move it out', async () => {
    const { controller, protectedNotes, noteId } = await startWithProtectedNote();
    const saveBeforeLock = vi.spyOn(protectedNotes, 'saveBeforeLock');
    const moveOut = vi.spyOn(protectedNotes, 'moveOut');

    await (
      await startMove(controller, noteId)
    ).moving;

    expect(saveBeforeLock.mock.invocationCallOrder[0]).toBeLessThan(moveOut.mock.invocationCallOrder[0] ?? 0);
  });

  it('a note that could not be moved out gets its tab back', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    vi.spyOn(protectedNotes, 'moveOut').mockRejectedValue(new ProtectedNotesError('accessDenied'));

    await (
      await startMove(controller, noteId)
    ).moving;

    expect(tabNamesOf(snapshot())).toHaveLength(1);
  });

  it('a note saved while it moved out stays protected and the user is told', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    vi.spyOn(protectedNotes, 'moveOut').mockRejectedValue(new ProtectedNotesError('protectedNoteChanged'));

    await (
      await startMove(controller, noteId)
    ).moving;

    expect(snapshot().notice).toBe(
      'Bank changed while it was being moved out, so it stays protected. Try moving it again.',
    );
  });

  it('a stopped move out that left its plain copy says so', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    vi.spyOn(protectedNotes, 'moveOut').mockRejectedValue(
      new ProtectedNotesError('protectedNoteChangedCopyKept'),
    );

    await (
      await startMove(controller, noteId)
    ).moving;

    expect(snapshot().notice).toBe(
      'Bank changed while it was being moved out, so it stays protected. An older plain copy could not be removed and is still in the notes folder.',
    );
  });

  it('a protected copy that could not be removed is said to be still there', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    const plain = { canonicalKey: BANK.toLowerCase(), displayPath: BANK, fileName: 'Bank.md' };
    vi.spyOn(protectedNotes, 'moveOut').mockResolvedValue({ note: plain, isProtectedCopyKept: true });

    await (
      await startMove(controller, noteId)
    ).moving;

    expect(snapshot().notice).toBe(
      `Bank was written to ${BANK}, but its protected copy could not be removed.`,
    );
  });

  it('a moved out note leaves reopenable tabs and the way back', async () => {
    const { controller, snapshot, noteId } = await startWithProtectedNote();

    await (
      await startMove(controller, noteId)
    ).moving;
    await controller.execute({ kind: 'reopenClosedTab' });
    await controller.execute({ kind: 'goBack' });

    expect(tabNamesOf(snapshot())).toEqual([]);
  });

  it('nothing is asked about moving out while the section is locked', async () => {
    const { controller, snapshot, noteId } = await startWithProtectedNote();
    await controller.execute({ kind: 'lockProtectedNotes' });

    await controller.execute({ kind: 'showProtectedMoveOut', noteId });

    expect(snapshot().protectedNotes?.movingOut).toBeUndefined();
  });

  it('the notes tree is read again when a stopped move out left its plain copy', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    vi.spyOn(protectedNotes, 'moveOut').mockRejectedValue(
      new ProtectedNotesError('protectedNoteChangedCopyKept'),
    );
    const treeRevision = snapshot().notes?.revision ?? 0;

    await (
      await startMove(controller, noteId)
    ).moving;

    expect(snapshot().notes?.revision).toBeGreaterThan(treeRevision);
  });

  it('a confirmed move that can no longer start says the note stays protected', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    vi.spyOn(protectedNotes, 'saveBeforeLock').mockImplementation(async () => {
      await controller.execute({ kind: 'switchWorkspace', workspaceId: 'default' });
      return true;
    });
    const moveOut = vi.spyOn(protectedNotes, 'moveOut');

    await (
      await startMove(controller, noteId)
    ).moving;

    expect(moveOut).not.toHaveBeenCalled();
    expect(snapshot().notice).toBe(
      'The note could not be moved out of Protected Notes. It is still protected.',
    );
  });

  it('an open still reading when the move starts adds no tab', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    await controller.execute({
      kind: 'closeTab',
      canonicalKey: snapshot().protectedNotes?.notes[0]?.canonicalKey ?? '',
    });
    const open = protectedNotes.open.bind(protectedNotes);
    let finishOpen: (() => void) | undefined;
    vi.spyOn(protectedNotes, 'open').mockImplementationOnce(
      (location, id) =>
        new Promise((resolve) => {
          finishOpen = () => resolve(open(location, id));
        }),
    );
    const opening = controller.execute({ kind: 'openProtectedNote', noteId });
    await vi.waitFor(() => expect(finishOpen).toBeDefined());
    const { finishMove } = holdTheMove(protectedNotes);
    const { moving } = await startMove(controller, noteId);

    finishOpen?.();
    await opening;
    await vi.waitFor(() =>
      expect(snapshot().notice).toBe(
        'Bank is being moved out of Protected Notes. Wait for the move to finish.',
      ),
    );
    const tabsAfterOpen = tabNamesOf(snapshot());
    await finishMove();
    await moving;

    expect(tabsAfterOpen).toEqual([]);
  });
});

describe('a move out that ends after the section locked', () => {
  it.each(['saving in other windows', 'writing the plain note'])('names no note after %s', async (heldAt) => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    let finish: () => void = () => undefined;
    const held =
      heldAt === 'saving in other windows'
        ? vi
            .spyOn(protectedNotes, 'saveBeforeLock')
            .mockImplementation(() => new Promise((resolve) => (finish = () => resolve(true))))
        : vi
            .spyOn(protectedNotes, 'moveOut')
            .mockImplementation(
              () => new Promise((_resolve, reject) => (finish = () => reject(new Error('disk full')))),
            );
    const { moving } = await startMove(controller, noteId);
    await vi.waitFor(() => expect(held).toHaveBeenCalled());
    await protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(snapshot().protectedNotes?.state).toBe('locked'));

    finish();
    await moving;

    expect(snapshot().notice ?? '').not.toContain('Bank');
    expect(snapshot().notice).toBeDefined();
  });

  const PLAIN = { canonicalKey: BANK.toLowerCase(), displayPath: BANK, fileName: 'Bank.md' };

  it.each([
    {
      leftBehind: 'a plain copy',
      end: () => Promise.reject(new ProtectedNotesError('protectedNoteChangedCopyKept')),
      notice:
        'A move could not remove a plain copy of a note. Delete it from the notes folder, or it stays readable.',
    },
    {
      leftBehind: 'the protected copy',
      end: () => Promise.resolve({ note: PLAIN, isProtectedCopyKept: true }),
      notice: 'A move could not remove a protected copy of a note. It stays in Protected Notes.',
    },
  ])('still says that $leftBehind was left behind', async ({ end, notice }) => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    let finish: () => void = () => undefined;
    const moveOut = vi
      .spyOn(protectedNotes, 'moveOut')
      .mockImplementation(() => new Promise((resolve) => (finish = () => resolve(end()))));
    const { moving } = await startMove(controller, noteId);
    await vi.waitFor(() => expect(moveOut).toHaveBeenCalled());
    await protectedNotes.lock(JOURNAL);
    await vi.waitFor(() => expect(snapshot().protectedNotes?.state).toBe('locked'));

    finish();
    await moving;

    expect(snapshot().notice).toBe(notice);
  });

  it('says without a name that a copy was left when the section locks before the move is over', async () => {
    const { controller, protectedNotes, snapshot, noteId } = await startWithProtectedNote();
    let finish: (() => void) | undefined;
    const list = vi.spyOn(protectedNotes, 'list');
    vi.spyOn(protectedNotes, 'moveOut').mockImplementation(() => {
      list.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve([]))));
      return Promise.resolve({ note: PLAIN, isProtectedCopyKept: true });
    });
    const { moving } = await startMove(controller, noteId);
    await vi.waitFor(() => expect(finish).toBeDefined());

    await controller.execute({ kind: 'lockProtectedNotes' });
    finish?.();
    await moving;

    expect(snapshot().notice).toBe(
      'A move could not remove a protected copy of a note. It stays in Protected Notes.',
    );
  });
});
