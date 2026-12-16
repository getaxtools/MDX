import { ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDesktopShell,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryNoteFiles,
  InMemoryNotesLocations,
  InMemoryProtectedNotes,
  InMemoryWorkspaceStore,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const PASSWORD = 'correct horse battery';

class RecordingDesktopShell extends InMemoryDesktopShell {
  readonly captureRequests: boolean[] = [];
  failingCaptureRequests = 0;

  override setExcludedFromCapture(isExcluded: boolean): Promise<void> {
    this.captureRequests.push(isExcluded);
    if (this.failingCaptureRequests > 0) {
      this.failingCaptureRequests -= 1;
      return Promise.reject(new Error('The window could not be marked'));
    }
    return super.setExcludedFromCapture(isExcluded);
  }
}

async function startInLockedJournal() {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(JOURNAL, PASSWORD);
  const bankId = await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
  await protectedNotes.lock(JOURNAL);
  const desktopShell = new RecordingDesktopShell();
  const waitingForNextFrame: (() => void)[] = [];
  const paintNextFrame = () => {
    for (const run of waitingForNextFrame.splice(0)) run();
  };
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
    desktopShell,
    afterPaint: (run) => waitingForNextFrame.push(run),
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
  paintNextFrame();
  paintNextFrame();
  const captureRequestsAtStart = desktopShell.captureRequests.splice(0);
  const unlock = () =>
    controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });
  const openBankDetails = () => controller.execute({ kind: 'openProtectedNote', noteId: bankId });
  const lock = () => controller.execute({ kind: 'lockProtectedNotes' });
  const toggleHidingFromCapture = () =>
    controller.execute({ kind: 'toggleProtectedContentHiddenFromCapture' });
  return {
    controller,
    desktopShell,
    captureRequestsAtStart,
    snapshot,
    paintNextFrame,
    unlock,
    lock,
    toggleHidingFromCapture,
    openBankDetails,
  };
}

describe('excluding the window from screen capture', () => {
  it('marks the window as shown to screen capture at start, while the section is locked', async () => {
    const { captureRequestsAtStart } = await startInLockedJournal();

    expect(captureRequestsAtStart).toEqual([false]);
  });

  it('capture excluded: the window is marked once the unlocked section shows its notes', async () => {
    const { desktopShell, unlock } = await startInLockedJournal();

    await unlock();

    expect(desktopShell.isExcludedFromCapture).toBe(true);
  });

  it('capture excluded: the window stays marked while a protected note is open', async () => {
    const { desktopShell, unlock, openBankDetails } = await startInLockedJournal();
    await unlock();

    await openBankDetails();

    expect(desktopShell.isExcludedFromCapture).toBe(true);
    expect(desktopShell.captureRequests).toEqual([true]);
  });

  it('lets the window back into screen capture once the section locks', async () => {
    const { desktopShell, paintNextFrame, unlock, lock, openBankDetails } = await startInLockedJournal();
    await unlock();
    await openBankDetails();

    await lock();
    paintNextFrame();
    paintNextFrame();

    expect(desktopShell.isExcludedFromCapture).toBe(false);
    expect(desktopShell.captureRequests).toEqual([true, false]);
  });

  it('keeps the window out of screen capture until the last protected frame is replaced', async () => {
    const { desktopShell, paintNextFrame, unlock, lock, openBankDetails } = await startInLockedJournal();
    await unlock();
    await openBankDetails();

    await lock();
    const isExcludedBeforeAnyFrame = desktopShell.isExcludedFromCapture;
    paintNextFrame();

    expect([isExcludedBeforeAnyFrame, desktopShell.isExcludedFromCapture]).toEqual([true, true]);
  });

  it('keeps the window out of screen capture when the section unlocks again before the frames are painted', async () => {
    const { desktopShell, paintNextFrame, unlock, lock } = await startInLockedJournal();
    await unlock();
    await lock();
    paintNextFrame();

    await unlock();
    paintNextFrame();
    paintNextFrame();

    expect(desktopShell.isExcludedFromCapture).toBe(true);
    expect(desktopShell.captureRequests).toEqual([true]);
  });

  it('waits the full frames again after a second lock, whatever an earlier lock was waiting for', async () => {
    const { desktopShell, paintNextFrame, unlock, lock } = await startInLockedJournal();
    await unlock();
    await lock();
    paintNextFrame();
    await unlock();

    await lock();
    paintNextFrame();

    expect(desktopShell.isExcludedFromCapture).toBe(true);
    paintNextFrame();
    expect(desktopShell.isExcludedFromCapture).toBe(false);
  });

  it('lets the window back into screen capture while a workspace without the section is shown', async () => {
    const { controller, desktopShell, snapshot, paintNextFrame, unlock } = await startInLockedJournal();
    await unlock();
    const defaultWorkspace = snapshot()
      .workspaces?.registry.workspaces()
      .find((workspace) => workspace.kindId === 'markdownViewer');

    await controller.execute({ kind: 'switchWorkspace', workspaceId: defaultWorkspace?.id ?? '' });
    paintNextFrame();
    paintNextFrame();

    expect(desktopShell.isExcludedFromCapture).toBe(false);
  });

  it('leaves the window in screen capture while hiding protected notes from capture is turned off', async () => {
    const { desktopShell, unlock, toggleHidingFromCapture, openBankDetails } = await startInLockedJournal();
    await toggleHidingFromCapture();

    await unlock();
    await openBankDetails();

    expect(desktopShell.isExcludedFromCapture).toBe(false);
    expect(desktopShell.captureRequests).toEqual([]);
  });

  it('lets the window back into screen capture once hiding is turned off while a protected note shows', async () => {
    const { desktopShell, paintNextFrame, unlock, toggleHidingFromCapture, openBankDetails } =
      await startInLockedJournal();
    await unlock();
    await openBankDetails();

    await toggleHidingFromCapture();
    paintNextFrame();
    paintNextFrame();

    expect(desktopShell.isExcludedFromCapture).toBe(false);
    expect(desktopShell.captureRequests).toEqual([true, false]);
  });

  it('takes the window out of screen capture at once when hiding is turned back on', async () => {
    const { desktopShell, paintNextFrame, unlock, toggleHidingFromCapture } = await startInLockedJournal();
    await unlock();
    await toggleHidingFromCapture();
    paintNextFrame();
    paintNextFrame();

    await toggleHidingFromCapture();

    expect(desktopShell.isExcludedFromCapture).toBe(true);
    expect(desktopShell.captureRequests).toEqual([true, false, true]);
  });

  it('asks again to mark the window after an attempt that failed', async () => {
    const { desktopShell, unlock, openBankDetails } = await startInLockedJournal();
    desktopShell.failingCaptureRequests = 1;
    await unlock();
    await vi.waitFor(() => expect(desktopShell.captureRequests).toEqual([true]));

    await openBankDetails();

    expect(desktopShell.isExcludedFromCapture).toBe(true);
    expect(desktopShell.captureRequests).toEqual([true, true]);
  });
});
