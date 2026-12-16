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
  type NewProtectedNote,
  type ProtectedNoteEdit,
  type ProtectedNoteSummary,
  ProtectedNotesError,
  type ProtectedNoteText,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const PASSWORD = 'correct horse battery';

class RecordingProtectedNotes extends InMemoryProtectedNotes {
  readonly calls: string[] = [];
  failingOpens = 0;
  isLockedElsewhere = false;
  private heldOpen: Promise<void> | undefined;

  /** The next note opened waits until the returned function is called. */
  holdNextOpen(): () => void {
    let release: () => void = () => undefined;
    this.heldOpen = new Promise((resolve) => (release = resolve));
    return release;
  }

  override list(location: string): Promise<ProtectedNoteSummary[]> {
    this.calls.push('list');
    return super.list(location);
  }

  override async open(location: string, noteId: string): Promise<ProtectedNoteText> {
    this.calls.push('open');
    const held = this.heldOpen;
    this.heldOpen = undefined;
    if (held) await held;
    if (this.isLockedElsewhere) throw new ProtectedNotesError('locked');
    if (this.failingOpens > 0) {
      this.failingOpens -= 1;
      throw new Error('The note could not be read');
    }
    return super.open(location, noteId);
  }

  override save(location: string, edit: ProtectedNoteEdit): Promise<number> {
    this.calls.push('save');
    return super.save(location, edit);
  }

  override create(location: string, note: NewProtectedNote): Promise<string> {
    this.calls.push('create');
    return super.create(location, note);
  }
}

async function startInUnlockedJournal() {
  const protectedNotes = new RecordingProtectedNotes();
  await protectedNotes.setUp(JOURNAL, PASSWORD);
  const bankId = await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
  const payslipId = await protectedNotes.create(JOURNAL, { title: 'Pay slip', folder: '' });
  await protectedNotes.create(JOURNAL, { title: 'Passport', folder: '' });
  const textOf = (noteId: string, text: string) =>
    protectedNotes.save(JOURNAL, { noteId, text, encoding: 'utf-8', hasByteOrderMark: false });
  await textOf(bankId, 'IBAN DE00 0000');
  await textOf(payslipId, 'Monthly salary 4821');
  await protectedNotes.lock(JOURNAL);
  const appState = new InMemoryAppState();
  let nextId = 0;
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles(),
    appState,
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
  await untilKindCodeIsBuilt(() => snapshot().protectedNotes?.state === 'locked');
  const unlock = () =>
    controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });
  await unlock();
  protectedNotes.calls.splice(0);
  const search = (query: string) => controller.execute({ kind: 'searchProtectedNotes', query });
  const foundTitles = () => snapshot().protectedNotes?.search?.foundNotes?.map((note) => note.title);
  return { controller, protectedNotes, appState, snapshot, unlock, search, foundTitles };
}

describe('searching an unlocked protected section', () => {
  it('search finds a protected note', async () => {
    const { search, foundTitles, snapshot } = await startInUnlockedJournal();

    await search('salary');

    expect(foundTitles()).toEqual(['Pay slip']);
    expect(snapshot().protectedNotes?.search?.query).toBe('salary');
  });

  it('lists every note again once the search is cleared', async () => {
    const { search, snapshot } = await startInUnlockedJournal();
    await search('salary');

    await search('');

    expect(snapshot().protectedNotes?.search).toBeUndefined();
    expect(snapshot().protectedNotes?.notes.map((note) => note.title)).toEqual([
      'Bank details',
      'Passport',
      'Pay slip',
    ]);
  });

  it('searching the section writes nothing to disk and keeps nothing in the app state', async () => {
    const { protectedNotes, appState, search } = await startInUnlockedJournal();
    const savesBefore = appState.saveCount;

    await search('salary');

    expect(protectedNotes.calls.every((call) => call === 'list' || call === 'open')).toBe(true);
    expect(appState.saveCount).toBe(savesBefore);
  });

  it('shows the matches of the newest search when an older one finishes later', async () => {
    const { protectedNotes, search, foundTitles, snapshot } = await startInUnlockedJournal();
    const releaseOlderSearch = protectedNotes.holdNextOpen();
    const olderSearch = search('salary');
    await vi.waitFor(() => expect(protectedNotes.calls).toContain('open'));

    await search('passport');
    releaseOlderSearch();
    await olderSearch;

    expect(snapshot().protectedNotes?.search?.query).toBe('passport');
    expect(foundTitles()).toEqual(['Passport']);
  });

  it('drops the results still being found when the section locks', async () => {
    const { controller, protectedNotes, search, unlock, snapshot } = await startInUnlockedJournal();
    const releaseSearch = protectedNotes.holdNextOpen();
    const searchUnderWay = search('salary');
    await vi.waitFor(() => expect(protectedNotes.calls).toContain('open'));

    await controller.execute({ kind: 'lockProtectedNotes' });
    await unlock();
    protectedNotes.calls.splice(0);
    releaseSearch();
    await searchUnderWay;

    expect(protectedNotes.calls).toEqual([]);
    expect(snapshot().protectedNotes?.search).toBeUndefined();
  });

  it('forgets the search when another workspace is shown', async () => {
    const { controller, search, snapshot } = await startInUnlockedJournal();
    await search('salary');
    const workspaces = snapshot().workspaces?.registry.workspaces() ?? [];
    const idOf = (kindId: string) => workspaces.find((workspace) => workspace.kindId === kindId)?.id ?? '';

    await controller.execute({ kind: 'switchWorkspace', workspaceId: idOf('markdownViewer') });
    await controller.execute({ kind: 'switchWorkspace', workspaceId: idOf('notes') });
    await vi.waitFor(() => expect(snapshot().protectedNotes?.state).toBe('unlocked'));

    expect(snapshot().protectedNotes?.search).toBeUndefined();
  });

  it('says so when the search could not read the notes, and lists no match', async () => {
    const { protectedNotes, search, foundTitles, snapshot } = await startInUnlockedJournal();
    protectedNotes.failingOpens = 1;

    await search('salary');

    expect(foundTitles()).toEqual([]);
    expect(snapshot().notice).toBe('The protected notes could not be searched.');
  });

  it('shows no failure when the section locks in another window while the search reads it', async () => {
    const { protectedNotes, search, snapshot } = await startInUnlockedJournal();
    protectedNotes.isLockedElsewhere = true;

    await search('salary');

    expect(snapshot().notice).toBeUndefined();
    expect(snapshot().protectedNotes?.search).toBeUndefined();
  });
});
