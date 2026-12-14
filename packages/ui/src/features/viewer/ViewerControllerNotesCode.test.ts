import { ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
  InMemoryNoteFiles,
  InMemoryNotesLocations,
  InMemoryProtectedNotes,
  InMemoryWorkspaceStore,
  type ProtectedNotesPort,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it } from 'vitest';
import { ViewerController, type NotesCodeLoader, type ViewerSnapshot } from './ViewerController';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const PLAN = 'E:\\Journal\\Plan.md';
const translator = createTranslator();

function createViewer(
  loadNotesCode?: NotesCodeLoader,
  storedState?: unknown,
  protectedNotes?: ProtectedNotesPort,
) {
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
    noteFiles: new InMemoryNoteFiles({ folders: [], notes: [PLAN] }),
    ...(loadNotesCode ? { loadNotesCode } : {}),
    ...(protectedNotes ? { protectedNotes } : {}),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  const snapshot = () => {
    if (!latest) throw new Error('no snapshot published');
    return latest;
  };
  return { controller, session, snapshot };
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

describe('the notes code the viewer loads apart from the start chunk', () => {
  it('shows the note tree once the notes code has arrived', async () => {
    const { controller, session, snapshot } = createViewer();

    await controller.start();
    await openJournal(controller, session);

    expect(snapshot().notes).toBeDefined();
  });

  it('takes the notes code a test gives it instead of loading its own', async () => {
    let asked = 0;
    const { controller, session, snapshot } = createViewer(async () => {
      asked += 1;
      return import('../notes/notesCode');
    });

    await controller.start();
    await openJournal(controller, session);

    expect(asked).toBe(1);
    expect(snapshot().notes).toBeDefined();
  });

  it('opens the window and says so when the notes code cannot load', async () => {
    const { controller, snapshot } = createViewer(failingLoader());

    await controller.start();

    expect(snapshot().notice).toBe(translator.translate('viewer.notes.loadFailed'));
    expect(snapshot().notes).toBeUndefined();
  });

  it('keeps a reset warning when the notes code cannot load in the same start', async () => {
    const { controller, snapshot } = createViewer(failingLoader(), 'not the saved state');

    await controller.start();

    expect(snapshot().notice).toBe(translator.translate('errors.appState.reset'));
  });

  it('opens no protected note when the notes code cannot load', async () => {
    const protectedNotes = new InMemoryProtectedNotes();
    await protectedNotes.setUp(JOURNAL, 'correct horse battery');
    const noteId = await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
    const { controller, session, snapshot } = createViewer(failingLoader(), undefined, protectedNotes);

    await controller.start();
    await openJournal(controller, session);
    await controller.execute({ kind: 'openProtectedNote', noteId });

    expect(snapshot().protectedNotes).toBeUndefined();
    expect(session.currentState().tabStrip.tabs()).toHaveLength(0);
  });

  it('leaves the note tree out when the notes code cannot load', async () => {
    const { controller, session, snapshot } = createViewer(failingLoader());
    await controller.start();

    await openJournal(controller, session);

    expect(snapshot().notes).toBeUndefined();
    expect(snapshot().workspaces?.shownWorkspaceId).toBe('workspace-1');
  });
});
