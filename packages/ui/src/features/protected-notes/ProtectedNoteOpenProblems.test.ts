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
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const PASSWORD = 'correct horse battery';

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
  await vi.waitFor(() => expect(snapshot().protectedNotes?.state).toBe('locked'));
  await controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });
  const openBankDetails = () => controller.execute({ kind: 'openProtectedNote', noteId: bankId });
  return { protectedNotes, snapshot, openBankDetails };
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
