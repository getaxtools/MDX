import { DEFAULT_WORKSPACE_ID, ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
  InMemoryNoteFiles,
  InMemoryNotesIndex,
  InMemoryNotesLocations,
  InMemoryProtectedNotes,
  InMemoryWorkspaceStore,
  type NoteCreation,
  InMemoryNotesMoves,
  type NoteFilesPort,
  type NotesMovePort,
  type ProtectedNotesPort,
  type UnfinishedNotesMove,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import {
  SETTLE_TURNED_OFF_KINDS_WITHIN_MS,
  ViewerController,
  type NotesCodeLoader,
  type ViewerSnapshot,
} from './ViewerController';
import { untilKindCodeIsBuilt } from './kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
/** The id the harness gives the first workspace a test creates, which openJournal creates. */
const JOURNAL_WORKSPACE_ID = 'workspace-1';
const PLAN = 'E:\\Journal\\Plan.md';
const translator = createTranslator();

interface CreateViewerOptions {
  readonly loadNotesCode?: NotesCodeLoader;
  readonly storedState?: unknown;
  readonly protectedNotes?: ProtectedNotesPort;
  readonly noteFiles?: NoteFilesPort;
  readonly notesMoves?: NotesMovePort;
  readonly notesIndex?: InMemoryNotesIndex;
}

/** Stands in for a move record the app cannot read, which only the catch-up asks for. */
class UnreadableNotesMoves extends InMemoryNotesMoves {
  override unfinishedMoves(): Promise<readonly UnfinishedNotesMove[]> {
    return Promise.reject(new Error('The moves cannot be read'));
  }
}

/**
 * The notes code loads on turns of its own, because a kind is turned on from a session change that
 * returns nothing, so a test waits for the load it gave the viewer and then for what the started
 * code reads before it publishes.
 */
async function untilNotesPublished(loaded: Promise<unknown>, isPublished: () => boolean): Promise<void> {
  await loaded.catch(() => undefined);
  await untilKindCodeIsBuilt(isPublished);
}

/** A write the test lets through, so a stop can be watched while the write is still in flight. */
function waitingFor() {
  let letThrough: () => void = () => undefined;
  const asked = new Promise<void>((resolve) => (letThrough = resolve));
  return { asked, finish: () => letThrough() };
}

function createViewer({
  loadNotesCode,
  storedState,
  protectedNotes,
  noteFiles,
  notesMoves,
  notesIndex,
}: CreateViewerOptions = {}) {
  let notesArrived: (loading: Promise<unknown>) => void = () => undefined;
  const loaded = new Promise<unknown>((resolve) => (notesArrived = resolve));
  const watchedLoadNotesCode: NotesCodeLoader = () => {
    const loading = (loadNotesCode ?? (() => import('../notes/notesCode')))();
    notesArrived(loading.catch(() => undefined));
    return loading;
  };
  let nextId = 0;
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles({ [PLAN]: '# Plan\n' }),
    appState: new InMemoryAppState(storedState),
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
    links: new InMemoryDocumentLinks(),
    notesLocations: new InMemoryNotesLocations(),
    ...(notesMoves ? { notesMoves } : {}),
    noteFiles: noteFiles ?? new InMemoryNoteFiles({ folders: [], notes: [PLAN] }),
    loadNotesCode: watchedLoadNotesCode,
    ...(notesIndex ? { notesIndex } : {}),
    ...(protectedNotes ? { protectedNotes } : {}),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  const snapshot = () => {
    if (!latest) throw new Error('no snapshot published');
    return latest;
  };
  return { controller, session, snapshot, loaded };
}

/** Opens a notes workspace, the flow that fills the notes tree from the loaded code. */
async function openJournal(controller: ViewerController, session: ViewerSession): Promise<void> {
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
}

function failingLoader(): NotesCodeLoader {
  return () => Promise.reject(new Error('The chunk could not be fetched'));
}

/**
 * Turns the Notes kind off with no notes workspace shown, because a shown notes workspace keeps the
 * kind running whether or not it is turned on.
 */
async function turnNotesOffAgain(controller: ViewerController, session: ViewerSession): Promise<void> {
  await controller.execute({ kind: 'switchWorkspace', workspaceId: DEFAULT_WORKSPACE_ID });
  session.updateWorkspaceKinds(() =>
    WorkspaceKindsState.fromSaved(
      { enabledKindIds: ['markdownViewer', 'notes'], activeKindId: 'markdownViewer' },
      ALL_KINDS_BUILT,
    ),
  );
  await controller.execute({ kind: 'setWorkspaceKindEnabled', kindId: 'notes', isEnabled: false });
}

describe('the notes code the viewer loads apart from the start chunk', () => {
  it('shows the note tree once the notes code has arrived', async () => {
    const { controller, session, snapshot, loaded } = createViewer();

    await controller.start();
    await openJournal(controller, session);
    await untilNotesPublished(loaded, () => snapshot().notes !== undefined);

    expect(snapshot().notes).toBeDefined();
  });

  it('takes the notes code a test gives it instead of loading its own', async () => {
    let asked = 0;
    const { controller, session, snapshot, loaded } = createViewer({
      loadNotesCode: async () => {
        asked += 1;
        return import('../notes/notesCode');
      },
    });

    await controller.start();
    await openJournal(controller, session);
    await untilNotesPublished(loaded, () => snapshot().notes !== undefined);

    expect(asked).toBe(1);
    expect(snapshot().notes).toBeDefined();
  });

  it('keeps a reset warning when the notes code cannot load afterwards', async () => {
    const { controller, session, snapshot, loaded } = createViewer({
      loadNotesCode: failingLoader(),
      storedState: 'not the saved state',
    });
    await controller.start();

    await openJournal(controller, session);
    await untilNotesPublished(loaded, () => snapshot().notice !== undefined);

    expect(snapshot().notice).toBe(translator.translate('errors.appState.reset'));
  });

  it('says the notes code could not load over a notice about something else', async () => {
    const { controller, session, snapshot, loaded } = createViewer({ loadNotesCode: failingLoader() });
    await controller.start();
    await controller.execute({ kind: 'setLanguage', language: 'de' });

    await openJournal(controller, session);
    await untilNotesPublished(
      loaded,
      () => snapshot().notice === translator.translate('viewer.notes.loadFailed'),
    );

    expect(snapshot().notice).toBe(translator.translate('viewer.notes.loadFailed'));
  });

  it('builds the rest of the notes features when one of them cannot catch up', async () => {
    const { controller, session, snapshot, loaded } = createViewer({
      notesMoves: new UnreadableNotesMoves(),
    });
    await controller.start();

    await openJournal(controller, session);
    await untilNotesPublished(loaded, () => snapshot().notes !== undefined);

    expect(snapshot().notes).toBeDefined();
    expect(snapshot().notice).toBe(translator.translate('viewer.notes.startFailed'));
  });

  it('opens no protected note when the notes code cannot load', async () => {
    const protectedNotes = new InMemoryProtectedNotes();
    await protectedNotes.setUp(JOURNAL, 'correct horse battery');
    const noteId = await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
    const { controller, session, snapshot } = createViewer({
      loadNotesCode: failingLoader(),
      protectedNotes,
    });

    await controller.start();
    await openJournal(controller, session);
    await controller.execute({ kind: 'openProtectedNote', noteId });

    expect(snapshot().protectedNotes).toBeUndefined();
    expect(session.currentState().tabStrip.tabs()).toHaveLength(0);
  });

  it('leaves the note tree out when the notes code cannot load', async () => {
    const { controller, session, snapshot } = createViewer({ loadNotesCode: failingLoader() });
    await controller.start();

    await openJournal(controller, session);

    expect(snapshot().notes).toBeUndefined();
    expect(snapshot().workspaces?.shownWorkspaceId).toBe('workspace-1');
  });
});

describe('the notes features as a kind that is turned on and off', () => {
  it('loads the notes code no earlier than the kind being turned on', async () => {
    let asked = 0;
    const { controller } = createViewer({
      loadNotesCode: async () => {
        asked += 1;
        return import('../notes/notesCode');
      },
    });

    await controller.start();

    expect(asked).toBe(0);
  });

  it('builds the notes features again when the kind is turned back on', async () => {
    const { controller, session, snapshot, loaded } = createViewer();
    await controller.start();
    await openJournal(controller, session);
    await untilNotesPublished(loaded, () => snapshot().notes !== undefined);
    await turnNotesOffAgain(controller, session);
    await controller.settleTurnedOffKinds();

    await controller.execute({ kind: 'setWorkspaceKindEnabled', kindId: 'notes', isEnabled: true });
    await controller.execute({ kind: 'switchWorkspace', workspaceId: JOURNAL_WORKSPACE_ID });
    await untilNotesPublished(loaded, () => snapshot().notes !== undefined);

    expect(snapshot().notes).toBeDefined();
  });

  it('waits for a note still being written before a turned-off kind has settled', async () => {
    const writing = waitingFor();
    const noteFiles = new InMemoryNoteFiles({ folders: [], notes: [PLAN] });
    const { controller, session, snapshot, loaded } = createViewer({
      noteFiles: Object.create(noteFiles, {
        createNote: {
          value: async (creation: NoteCreation) => {
            await writing.asked;
            return noteFiles.createNote(creation);
          },
        },
      }) as NoteFilesPort,
    });
    await controller.start();
    await openJournal(controller, session);
    await untilNotesPublished(loaded, () => snapshot().notes !== undefined);
    const created = controller.execute({ kind: 'createNote', parent: '', name: 'New' });
    await turnNotesOffAgain(controller, session);

    vi.useFakeTimers({ shouldAdvanceTime: true });
    let hasSettled = false;
    const settling = controller.settleTurnedOffKinds().then(() => (hasSettled = true));
    await vi.advanceTimersByTimeAsync(SETTLE_TURNED_OFF_KINDS_WITHIN_MS - 1);
    const hasSettledWhileWriting = hasSettled;
    writing.finish();
    await created;
    await settling;
    vi.useRealTimers();

    expect(hasSettledWhileWriting).toBe(false);
    expect(hasSettled).toBe(true);
  });

  it('stops the notes index when the kind is turned off before the workspace is left', async () => {
    const notesIndex = new InMemoryNotesIndex();
    const { controller, session, snapshot, loaded } = createViewer({ notesIndex });
    await controller.start();
    await openJournal(controller, session);
    await untilNotesPublished(loaded, () => snapshot().notes !== undefined);
    expect(notesIndex.shownLocationId).toBeDefined();

    await controller.execute({ kind: 'setWorkspaceKindEnabled', kindId: 'notes', isEnabled: false });
    await controller.execute({ kind: 'switchWorkspace', workspaceId: DEFAULT_WORKSPACE_ID });

    expect(notesIndex.shownLocationId).toBeUndefined();
  });

  it('says the notes code could not load when the kind is turned on', async () => {
    const { controller, session, snapshot, loaded } = createViewer({ loadNotesCode: failingLoader() });
    await controller.start();

    await openJournal(controller, session);
    await untilNotesPublished(loaded, () => snapshot().notice !== undefined);

    expect(snapshot().notice).toBe(translator.translate('viewer.notes.loadFailed'));
  });
});
