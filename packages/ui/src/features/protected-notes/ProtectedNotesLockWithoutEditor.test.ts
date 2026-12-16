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
  type ProtectedNotesLockedListener,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

vi.mock('@mdx/editor', () => {
  throw new Error('the editor code cannot be loaded');
});

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const SECRET_TEXT = 'PIN 4821 for the blue card';

/** The app may hear of its own lock only after the call returns, which then has the tabs to close. */
class LateToAnnounceProtectedNotes extends InMemoryProtectedNotes {
  isHoldingBack = false;

  override onLocked(listener: ProtectedNotesLockedListener) {
    return super.onLocked((locationKeys, generation) => {
      if (!this.isHoldingBack) listener(locationKeys, generation);
    });
  }
}

async function windowShowingAProtectedNote() {
  const protectedNotes = new LateToAnnounceProtectedNotes();
  await protectedNotes.setUp(JOURNAL, 'correct horse battery');
  const noteId = await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
  await protectedNotes.save(JOURNAL, {
    noteId,
    text: SECRET_TEXT,
    encoding: 'utf-8',
    hasByteOrderMark: false,
  });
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
  const snapshot = () => {
    if (!latest) throw new Error('no snapshot published');
    return latest;
  };
  await untilKindCodeIsBuilt(() => snapshot().protectedNotes?.state === 'unlocked');
  await controller.execute({ kind: 'openProtectedNote', noteId });
  await vi.waitFor(() => expect(snapshot().activeDocument?.source).toBe(SECRET_TEXT));
  return { controller, snapshot, protectedNotes };
}

/** Only reading the section again can answer this, so showing it proves the read was published. */
function answerLaterReadsAsRemembered(protectedNotes: InMemoryProtectedNotes): void {
  const readStatus = protectedNotes.status.bind(protectedNotes);
  vi.spyOn(protectedNotes, 'status').mockImplementation(async (location) => ({
    ...(await readStatus(location)),
    canUnlockOnThisPc: true,
  }));
}

const tabNamesOf = (snapshot: ViewerSnapshot) =>
  snapshot.viewer.tabStrip.tabs().map((tab) => tab.location.fileName);

describe('a lock while the editor code cannot be loaded', () => {
  it('closes the notes, then reads the section again and shows it', async () => {
    const { controller, snapshot, protectedNotes } = await windowShowingAProtectedNote();
    answerLaterReadsAsRemembered(protectedNotes);
    protectedNotes.isHoldingBack = true;

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(tabNamesOf(snapshot())).toEqual([]);
    expect(snapshot().activeDocument).toBeUndefined();
    expect(snapshot().protectedNotes).toMatchObject({ state: 'locked', notes: [], canUnlockOnThisPc: true });
  });

  it('reads the section again when the lock came from elsewhere', async () => {
    const { snapshot, protectedNotes } = await windowShowingAProtectedNote();
    answerLaterReadsAsRemembered(protectedNotes);

    await protectedNotes.lockAll();

    await vi.waitFor(() =>
      expect(snapshot().protectedNotes).toMatchObject({ state: 'locked', canUnlockOnThisPc: true }),
    );
    expect(tabNamesOf(snapshot())).toEqual([]);
  });

  it('reports why a lock failed, after listing the still unlocked section again', async () => {
    const { controller, snapshot, protectedNotes } = await windowShowingAProtectedNote();
    vi.spyOn(protectedNotes, 'lock').mockRejectedValue(new Error('the lock failed'));
    vi.spyOn(protectedNotes, 'lockAll').mockRejectedValue(new Error('lock all failed'));

    await expect(controller.execute({ kind: 'lockProtectedNotes' })).rejects.toThrow('the lock failed');

    expect(tabNamesOf(snapshot())).toEqual([]);
    expect(snapshot().protectedNotes?.notes.map((note) => note.title)).toEqual(['Bank details']);
  });
});
