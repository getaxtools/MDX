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
  type ProtectedNotesFailure,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import type { ViewerCommand } from '../viewer/viewerCommands';
import type { ProtectedNotesView } from './ProtectedNotesActions';
import ProtectedNotesSection from './ProtectedNotesSection.svelte';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const COPY = 'E:\\Copy';
const PASSWORD = 'correct horse battery';
const BACKUP_FOLDER = 'D:\\Backups\\MDX protected notes backup';

class FailingProtectedNotes extends InMemoryProtectedNotes {
  backUpFailure: ProtectedNotesFailure | undefined;
  restoreFailure: ProtectedNotesFailure | undefined;

  override backUp(location: string): Promise<string | undefined> {
    if (this.backUpFailure) return Promise.reject(new ProtectedNotesError(this.backUpFailure));
    return super.backUp(location);
  }

  override restore(location: string): Promise<boolean> {
    if (this.restoreFailure) return Promise.reject(new ProtectedNotesError(this.restoreFailure));
    return super.restore(location);
  }
}

async function startWithJournal() {
  const protectedNotes = new FailingProtectedNotes();
  await protectedNotes.setUp(JOURNAL, PASSWORD);
  for (const title of ['Bank details', 'Passport']) {
    const noteId = await protectedNotes.create(JOURNAL, { title, folder: '' });
    await protectedNotes.save(JOURNAL, {
      noteId,
      text: `# ${title}`,
      encoding: 'utf-8',
      hasByteOrderMark: false,
    });
  }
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
  const snapshot = () => {
    if (!latest) throw new Error('no snapshot published');
    return latest;
  };
  const showNotesWorkspace = async (name: string, notesLocationPath: string) => {
    await controller.execute({ kind: 'createWorkspace', name, kindId: 'notes', notesLocationPath });
    await untilKindCodeIsBuilt(() => snapshot().protectedNotes !== undefined);
  };
  await showNotesWorkspace('Journal', JOURNAL);
  const unlock = () =>
    controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });
  const backUp = () => controller.execute({ kind: 'backUpProtectedNotes' });
  const restore = () => controller.execute({ kind: 'restoreProtectedBackup' });
  return { controller, protectedNotes, snapshot, showNotesWorkspace, unlock, backUp, restore };
}

describe('backing up and restoring a protected section', () => {
  it('restore from backup: a backup restored to a new notes location unlocks and every note opens', async () => {
    const { controller, protectedNotes, snapshot, showNotesWorkspace, unlock, backUp, restore } =
      await startWithJournal();
    await backUp();
    await showNotesWorkspace('Copy', COPY);
    expect(snapshot().protectedNotes?.state).toBe('notSetUp');
    protectedNotes.chosenFolder = BACKUP_FOLDER;

    await restore();
    expect(snapshot().protectedNotes?.state).toBe('locked');
    await unlock();

    const notes = snapshot().protectedNotes?.notes ?? [];
    expect(notes.map((note) => note.title)).toEqual(['Bank details', 'Passport']);
    for (const note of notes) {
      await controller.execute({ kind: 'openProtectedNote', noteId: note.noteId });
      await vi.waitFor(() => expect(snapshot().activeDocument?.source).toBe(`# ${note.title}`));
    }
  });

  it('says where the backup was made, and backs up a locked section too', async () => {
    const { snapshot, backUp } = await startWithJournal();
    expect(snapshot().protectedNotes?.state).toBe('locked');

    await backUp();

    expect(snapshot().notice).toBe(
      `The protected notes were backed up, still encrypted, to ${BACKUP_FOLDER}.`,
    );
  });

  it('saves the unsaved edits of an open note first, so the backup holds them', async () => {
    const { controller, protectedNotes, snapshot, showNotesWorkspace, unlock, backUp, restore } =
      await startWithJournal();
    await unlock();
    const [note] = snapshot().protectedNotes?.notes ?? [];
    await controller.execute({ kind: 'openProtectedNote', noteId: note?.noteId ?? '' });
    controller.updateEditedText(`protected:e:\\journal|${note?.noteId ?? ''}`, '# Bank details\n\nPIN 4822');

    await backUp();
    await showNotesWorkspace('Copy', COPY);
    protectedNotes.chosenFolder = BACKUP_FOLDER;
    await restore();
    await unlock();

    expect((await protectedNotes.open(COPY, note?.noteId ?? '')).text).toBe('# Bank details\n\nPIN 4822');
  });

  it('makes no backup when an edit could not be saved, and says so', async () => {
    const { controller, protectedNotes, snapshot, unlock, backUp } = await startWithJournal();
    await unlock();
    const [note] = snapshot().protectedNotes?.notes ?? [];
    await controller.execute({ kind: 'openProtectedNote', noteId: note?.noteId ?? '' });
    controller.updateEditedText(`protected:e:\\journal|${note?.noteId ?? ''}`, 'PIN 4822');
    vi.spyOn(protectedNotes, 'save').mockRejectedValue(new Error('disk full'));
    const madeBackup = vi.spyOn(protectedNotes, 'backUp');

    await backUp();

    expect(madeBackup).not.toHaveBeenCalled();
    expect(snapshot().notice).toBe(
      'Some edits to protected notes could not be saved, so no backup was made. Save them, then back up again.',
    );
  });

  it('says how to open a restored section', async () => {
    const { protectedNotes, snapshot, showNotesWorkspace, backUp, restore } = await startWithJournal();
    await backUp();
    await showNotesWorkspace('Copy', COPY);
    protectedNotes.chosenFolder = BACKUP_FOLDER;

    await restore();

    expect(snapshot().notice).toBe(
      'The protected notes were restored. Unlock them with the password or recovery key they had when they were backed up.',
    );
  });

  it('changes nothing when the folder dialog is cancelled', async () => {
    const { protectedNotes, snapshot, showNotesWorkspace, backUp, restore } = await startWithJournal();
    protectedNotes.chosenFolder = undefined;

    await backUp();
    await showNotesWorkspace('Copy', COPY);
    await restore();

    expect(snapshot().notice).toBeUndefined();
    expect(snapshot().protectedNotes?.state).toBe('notSetUp');
  });

  it('says so when the chosen folder is not a backup', async () => {
    const { snapshot, showNotesWorkspace, restore } = await startWithJournal();
    await showNotesWorkspace('Copy', COPY);

    await restore();

    expect(snapshot().notice).toBe(
      'That folder is not a backup of protected notes. Choose the backup folder itself.',
    );
    expect(snapshot().protectedNotes?.state).toBe('notSetUp');
  });

  it('says so when the backup was damaged or changed outside the app', async () => {
    const { protectedNotes, snapshot, showNotesWorkspace, restore } = await startWithJournal();
    await showNotesWorkspace('Copy', COPY);
    protectedNotes.restoreFailure = 'tampered';

    await restore();

    expect(snapshot().notice).toBe(
      'The backup is damaged or was changed outside MDX, so it was not restored.',
    );
  });

  it('shows the section that another window set up meanwhile, instead of restoring over it', async () => {
    const { protectedNotes, snapshot, showNotesWorkspace, restore } = await startWithJournal();
    await showNotesWorkspace('Copy', COPY);
    await protectedNotes.setUp(COPY, PASSWORD);

    await restore();

    expect(snapshot().notice).toBe('This notes folder already has a protected section.');
    expect(snapshot().protectedNotes?.state).toBe('unlocked');
  });

  it.each([
    {
      failure: 'tooLarge' as const,
      notice:
        'The protected notes could not be backed up there. Check that the drive has room for them, then try again.',
    },
    { failure: 'unavailable' as const, notice: 'The protected notes could not be backed up.' },
  ])('says so when the backup fails with $failure', async ({ failure, notice }) => {
    const { protectedNotes, snapshot, backUp } = await startWithJournal();
    protectedNotes.backUpFailure = failure;

    await backUp();

    expect(snapshot().notice).toBe(notice);
  });

  it('says so when the restore fails for another reason', async () => {
    const { protectedNotes, snapshot, showNotesWorkspace, restore } = await startWithJournal();
    await showNotesWorkspace('Copy', COPY);
    protectedNotes.restoreFailure = 'unavailable';

    await restore();

    expect(snapshot().notice).toBe('The protected notes could not be restored.');
  });
});

const NOT_SET_UP: ProtectedNotesView = {
  state: 'notSetUp',
  canUnlockOnThisPc: false,
  notes: [],
  isBusy: false,
};

function renderSection(view: ProtectedNotesView) {
  const onCommand = vi.fn<(command: ViewerCommand) => void>();
  render(ProtectedNotesSection, {
    view,
    translator: createTranslator(),
    isExpanded: true,
    onToggleExpanded: vi.fn(),
    onCommand,
  });
  return { onCommand };
}

describe('backup buttons of the protected notes section', () => {
  it('offers to restore a backup only where no section is set up', async () => {
    const { onCommand } = renderSection(NOT_SET_UP);

    await userEvent.click(screen.getByRole('button', { name: 'Restore from Backup…' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'restoreProtectedBackup' });
    expect(screen.queryByRole('button', { name: 'Back Up Protected Notes…' })).toBeNull();
  });

  it.each(['locked', 'unlocked'] as const)('offers a backup of a %s section', async (state) => {
    const { onCommand } = renderSection({ ...NOT_SET_UP, state });

    await userEvent.click(screen.getByRole('button', { name: 'Back Up Protected Notes…' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'backUpProtectedNotes' });
    expect(screen.queryByRole('button', { name: 'Restore from Backup…' })).toBeNull();
  });

  it('offers no backup while a folder warning waits', () => {
    renderSection({ ...NOT_SET_UP, state: 'unlocked', folderWarning: 'olderNotes' });

    expect(screen.queryByRole('button', { name: 'Back Up Protected Notes…' })).toBeNull();
  });
});
