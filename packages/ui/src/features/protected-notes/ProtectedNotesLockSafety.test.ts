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
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const PASSWORD = 'correct horse battery';
const SECRET_TEXT = 'PIN 4821 for the blue card';

/** One app window showing the Journal Notes workspace, all windows sharing one protected section. */
async function openWindow(protectedNotes: InMemoryProtectedNotes) {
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
  await untilKindCodeIsBuilt(() => snapshot().protectedNotes !== undefined);
  return { controller, session, snapshot };
}

/** A section whose lock finishes a moment after its windows hear of it, as a native lock can. */
class SlowToLockProtectedNotes extends InMemoryProtectedNotes {
  override async lock(location: string): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    return super.lock(location);
  }
}

async function sectionWithOneNote(protectedNotes = new InMemoryProtectedNotes()) {
  await protectedNotes.setUp(JOURNAL, PASSWORD);
  const noteId = await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
  await protectedNotes.save(JOURNAL, {
    noteId,
    text: SECRET_TEXT,
    encoding: 'utf-8',
    hasByteOrderMark: false,
  });
  return { protectedNotes, noteId, noteKey: `protected:e:\\journal|${noteId}` };
}

async function windowShowingTheNote(protectedNotes: InMemoryProtectedNotes, noteId: string) {
  const opened = await openWindow(protectedNotes);
  await vi.waitFor(() => expect(opened.snapshot().protectedNotes?.state).toBe('unlocked'));
  await opened.controller.execute({ kind: 'openProtectedNote', noteId });
  await vi.waitFor(() => expect(opened.snapshot().activeDocument?.source).toBe(SECRET_TEXT));
  return opened;
}

function isOutsideTheApp(value: object): boolean {
  return value === globalThis || value instanceof globalThis.Node || value instanceof globalThis.Window;
}

function valuesInside(value: object): unknown[] {
  if (value instanceof Map)
    return [...(value as Map<unknown, unknown>).keys(), ...(value as Map<unknown, unknown>).values()];
  if (value instanceof Set) return [...(value as Set<unknown>).values()];
  return Object.values(value as Record<string, unknown>);
}

/**
 * Every string an object holds, through its fields, arrays, maps and sets, but not the DOM, functions,
 * or the given objects, such as the fake that stands in for the encrypted section itself.
 */
function reachableStrings(
  root: unknown,
  { except = [] }: { readonly except?: readonly unknown[] } = {},
): string[] {
  const seen = new Set<unknown>(except);
  const strings: string[] = [];
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === 'string') strings.push(value);
    if (typeof value !== 'object' || value === null || seen.has(value) || isOutsideTheApp(value)) continue;
    seen.add(value);
    pending.push(...valuesInside(value));
  }
  return strings;
}

const tabNamesOf = (snapshot: ViewerSnapshot) =>
  snapshot.viewer.tabStrip.tabs().map((tab) => tab.location.fileName);

describe('nothing of a protected note stays after the lock', () => {
  it('leaves no text of the note in the window, its edits or the shared render cache', async () => {
    const { protectedNotes, noteId, noteKey } = await sectionWithOneNote();
    const { controller, snapshot } = await windowShowingTheNote(protectedNotes, noteId);
    await controller.execute({ kind: 'toggleEditing' });
    expect(snapshot().editingMode).toBe('richText');
    controller.updateEditedText(noteKey, `${SECRET_TEXT} and the PUK`);
    SHARED_RENDER_CACHE.set(`table:${noteKey}:| ${SECRET_TEXT} |`, `<td>${SECRET_TEXT}</td>`);
    const heldTexts = () => reachableStrings(controller, { except: [protectedNotes] });
    expect(heldTexts().some((text) => text.includes('4821'))).toBe(true);

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(heldTexts().filter((text) => text.includes('4821'))).toEqual([]);
    expect(SHARED_RENDER_CACHE.holdsText('4821')).toBe(false);
  });

  it('has dropped the render of the note from the shared cache when a slow lock returns', async () => {
    const { protectedNotes, noteId, noteKey } = await sectionWithOneNote(new SlowToLockProtectedNotes());
    const { controller } = await windowShowingTheNote(protectedNotes, noteId);
    await controller.execute({ kind: 'toggleEditing' });
    SHARED_RENDER_CACHE.set(`table:${noteKey}:| ${SECRET_TEXT} |`, `<td>${SECRET_TEXT}</td>`);

    await controller.execute({ kind: 'lockProtectedNotes' });

    expect(SHARED_RENDER_CACHE.holdsText('4821')).toBe(false);
  });
});

describe('a lock saves the edits of every window first', () => {
  it('a lock from one window saves the unsaved edits of another', async () => {
    const { protectedNotes, noteId, noteKey } = await sectionWithOneNote();
    const first = await windowShowingTheNote(protectedNotes, noteId);
    const second = await windowShowingTheNote(protectedNotes, noteId);
    second.controller.updateEditedText(noteKey, 'PIN 4822');

    await first.controller.execute({ kind: 'lockProtectedNotes' });

    await vi.waitFor(() => expect(tabNamesOf(second.snapshot())).toEqual([]));
    await protectedNotes.unlock(JOURNAL, PASSWORD, false);
    expect((await protectedNotes.open(JOURNAL, noteId)).text).toBe('PIN 4822');
    expect(first.snapshot().protectedNotes?.isAskingToLock).toBeUndefined();
  });

  it('asks before a lock that would lose an edit no window could save, and cancelling keeps it all', async () => {
    const { protectedNotes, noteId, noteKey } = await sectionWithOneNote();
    const first = await windowShowingTheNote(protectedNotes, noteId);
    const second = await windowShowingTheNote(protectedNotes, noteId);
    second.controller.updateEditedText(noteKey, 'PIN 4822');
    vi.spyOn(protectedNotes, 'save').mockRejectedValue(new Error('disk full'));

    await first.controller.execute({ kind: 'lockProtectedNotes' });
    expect(first.snapshot().protectedNotes).toMatchObject({ state: 'unlocked', isAskingToLock: true });
    await first.controller.execute({ kind: 'cancelProtectedLock' });

    expect(first.snapshot().protectedNotes?.isAskingToLock).toBeUndefined();
    expect(tabNamesOf(second.snapshot())).toEqual(['Bank details']);
    expect(second.snapshot().unsavedDocumentKeys.has(noteKey)).toBe(true);
  });

  it('locks anyway when the user chooses it, and the window that lost edits says so', async () => {
    const { protectedNotes, noteId, noteKey } = await sectionWithOneNote();
    const first = await windowShowingTheNote(protectedNotes, noteId);
    const second = await windowShowingTheNote(protectedNotes, noteId);
    second.controller.updateEditedText(noteKey, 'PIN 4822');
    vi.spyOn(protectedNotes, 'save').mockRejectedValue(new Error('disk full'));
    await first.controller.execute({ kind: 'lockProtectedNotes' });

    await first.controller.execute({ kind: 'confirmProtectedLock' });

    await vi.waitFor(() => expect(tabNamesOf(second.snapshot())).toEqual([]));
    expect(first.snapshot().protectedNotes?.state).toBe('locked');
    expect(second.snapshot().notice).toBe(
      'Some edits to protected notes could not be saved before the section locked.',
    );
  });

  it('locking every section, as on sleep, saves every window first', async () => {
    const { protectedNotes, noteId, noteKey } = await sectionWithOneNote();
    const shown = await windowShowingTheNote(protectedNotes, noteId);
    shown.controller.updateEditedText(noteKey, 'PIN 4823');

    await protectedNotes.lockAll();

    await vi.waitFor(() => expect(tabNamesOf(shown.snapshot())).toEqual([]));
    await protectedNotes.unlock(JOURNAL, PASSWORD, false);
    expect((await protectedNotes.open(JOURNAL, noteId)).text).toBe('PIN 4823');
  });
});

describe('a protected note is never copied as HTML, and exported or printed only once the user accepts', () => {
  it('refuses Copy as HTML with a notice', async () => {
    const { protectedNotes, noteId } = await sectionWithOneNote();
    const { controller, snapshot } = await windowShowingTheNote(protectedNotes, noteId);

    await controller.execute({ kind: 'copyAsHtml' });

    expect(snapshot().notice).toBe('Protected notes cannot be copied as HTML yet.');
    expect(snapshot().copyAsHtmlRequest ?? 0).toBe(0);
  });

  it.each([
    { command: { kind: 'exportDocument', format: 'html' }, dialog: 'protectedExportWarning' },
    { command: { kind: 'exportDocument', format: 'plainText' }, dialog: 'protectedExportWarning' },
    { command: { kind: 'print' }, dialog: 'protectedPrintWarning' },
  ] as const)('asks before $command.kind and starts nothing yet', async ({ command, dialog }) => {
    const { protectedNotes, noteId } = await sectionWithOneNote();
    const { controller, snapshot } = await windowShowingTheNote(protectedNotes, noteId);

    await controller.execute(command);

    expect(snapshot().openDialog).toBe(dialog);
    expect(snapshot().exportRequest).toBeUndefined();
    expect(snapshot().printRequest ?? 0).toBe(0);
  });
});

describe('a recovery key not confirmed yet', () => {
  async function setUpWithoutConfirming() {
    const protectedNotes = new InMemoryProtectedNotes();
    const opened = await openWindow(protectedNotes);
    await opened.controller.execute({ kind: 'showProtectedSetUp' });
    await opened.controller.execute({ kind: 'setUpProtectedSection', password: PASSWORD });
    const recoveryKey = opened.snapshot().protectedNotes?.recoveryKey;
    return { ...opened, protectedNotes, recoveryKey };
  }

  it('is covered while the section is locked and shown again once it is unlocked', async () => {
    const { controller, snapshot, recoveryKey } = await setUpWithoutConfirming();

    await controller.execute({ kind: 'lockProtectedNotes' });
    expect(snapshot().protectedNotes).toMatchObject({ state: 'locked', isRecoveryKeyCovered: true });
    expect(snapshot().protectedNotes?.recoveryKey).toBeUndefined();
    expect(reachableStrings(snapshot()).includes(recoveryKey ?? '?')).toBe(false);
    await controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });

    expect(snapshot().protectedNotes?.recoveryKey).toBe(recoveryKey);
    expect(snapshot().openDialog).toBe('protectedSetUp');
    await controller.execute({ kind: 'finishProtectedSetUp' });
    expect(snapshot().protectedNotes?.recoveryKey).toBeUndefined();
  });

  it('cannot be confirmed while the section is locked', async () => {
    const { controller, snapshot } = await setUpWithoutConfirming();
    await controller.execute({ kind: 'lockProtectedNotes' });

    await controller.execute({ kind: 'finishProtectedSetUp' });

    expect(snapshot().protectedNotes?.isRecoveryKeyCovered).toBe(true);
  });

  it('is not dropped when another workspace is shown: the user is warned and finds it on coming back', async () => {
    const { controller, snapshot, recoveryKey } = await setUpWithoutConfirming();

    await controller.execute({ kind: 'createWorkspace', name: 'Docs', kindId: 'markdownViewer' });
    await vi.waitFor(() => expect(snapshot().protectedNotes).toBeUndefined());
    expect(snapshot().notice).toContain('its recovery key still has to be confirmed');
    expect(snapshot().openDialog).toBeUndefined();
    const journalId = snapshot()
      .workspaces?.registry.workspaces()
      .find((workspace) => workspace.name === 'Journal')?.id;
    await controller.execute({ kind: 'switchWorkspace', workspaceId: journalId ?? '' });

    await vi.waitFor(() => expect(snapshot().protectedNotes?.recoveryKey).toBe(recoveryKey));
    expect(snapshot().openDialog).toBe('protectedSetUp');
  });
});

/** A section every lock reached while it was being set up: the folder is set up and stays locked. */
class LockedWhileSettingUp extends InMemoryProtectedNotes {
  private isKeptLocked = false;
  isStatusUnreadable = false;

  override async setUp(location: string, password: string) {
    const answer = await super.setUp(location, password);
    this.isKeptLocked = true;
    return answer;
  }

  override async unlock(location: string, password: string, shouldRemember: boolean) {
    this.isKeptLocked = false;
    return super.unlock(location, password, shouldRemember);
  }

  override async status(location: string) {
    const status = await super.status(location);
    if (!status.isSetUp) return status;
    if (this.isStatusUnreadable) throw new Error('the folder cannot be read');
    return this.isKeptLocked ? { ...status, isUnlocked: false } : status;
  }
}

describe('a set-up that every section locked during', () => {
  async function setUpDuringALock(protectedNotes = new LockedWhileSettingUp()) {
    const opened = await openWindow(protectedNotes);
    await opened.controller.execute({ kind: 'showProtectedSetUp' });
    await opened.controller.execute({ kind: 'setUpProtectedSection', password: PASSWORD });
    return opened;
  }

  it('shows the section locked and keeps the recovery key covered until it is unlocked', async () => {
    const { controller, snapshot } = await setUpDuringALock();

    expect(snapshot().protectedNotes).toMatchObject({ state: 'locked', isRecoveryKeyCovered: true });
    expect(snapshot().protectedNotes?.recoveryKey).toBeUndefined();
    await controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });

    expect(snapshot().protectedNotes?.recoveryKey).toBeDefined();
  });

  it('shows the section locked when its state cannot be read after the set-up', async () => {
    const protectedNotes = new LockedWhileSettingUp();
    protectedNotes.isStatusUnreadable = true;

    const { snapshot } = await setUpDuringALock(protectedNotes);

    expect(snapshot().protectedNotes).toMatchObject({ state: 'locked', isRecoveryKeyCovered: true });
    expect(snapshot().protectedNotes?.recoveryKey).toBeUndefined();
  });
});

/** A set-up that writes the folder only once the test lets it. */
class SetUpOnRelease extends InMemoryProtectedNotes {
  release: () => void = () => undefined;

  override async setUp(location: string, password: string) {
    await new Promise<void>((resolve) => (this.release = resolve));
    return super.setUp(location, password);
  }
}

describe('a set-up whose workspace was left and shown again', () => {
  it('shows the section set up with its recovery key once the set-up ends', async () => {
    const protectedNotes = new SetUpOnRelease();
    const { controller, snapshot } = await openWindow(protectedNotes);
    const journalId = snapshot()
      .workspaces?.registry.workspaces()
      .find((workspace) => workspace.name === 'Journal')?.id;
    await controller.execute({ kind: 'showProtectedSetUp' });
    const settingUp = controller.execute({ kind: 'setUpProtectedSection', password: PASSWORD });
    await controller.execute({ kind: 'createWorkspace', name: 'Docs', kindId: 'markdownViewer' });
    await vi.waitFor(() => expect(snapshot().protectedNotes).toBeUndefined());
    await controller.execute({ kind: 'switchWorkspace', workspaceId: journalId ?? '' });
    await vi.waitFor(() => expect(snapshot().protectedNotes?.state).toBe('notSetUp'));

    protectedNotes.release();
    await settingUp;

    expect(snapshot().protectedNotes?.state).toBe('unlocked');
    expect(snapshot().protectedNotes?.recoveryKey).toBeDefined();
  });
});

describe('a lock announcement older than a status this window already showed', () => {
  it('still closes the tabs of the section the status showed locked', async () => {
    const { protectedNotes, noteId } = await sectionWithOneNote();
    const { controller, snapshot } = await windowShowingTheNote(protectedNotes, noteId);
    const { generation } = await protectedNotes.status(JOURNAL);
    vi.spyOn(protectedNotes, 'status').mockResolvedValue({
      isSetUp: true,
      isUnlocked: false,
      canUnlockOnThisPc: false,
      isReencrypting: false,
      generation: generation + 100,
    });
    await controller.execute({ kind: 'forgetProtectedOnThisPc' });
    expect(snapshot().protectedNotes?.state).toBe('locked');
    expect(tabNamesOf(snapshot())).toEqual(['Bank details']);

    protectedNotes.announceLockAt(['e:\\journal'], generation + 1);

    await vi.waitFor(() => expect(tabNamesOf(snapshot())).toEqual([]));
  });
});

describe('a lock announcement that names the shown section with an old generation among newer ones', () => {
  it('still closes the tabs of the section the status showed locked', async () => {
    const { protectedNotes, noteId } = await sectionWithOneNote();
    const { controller, snapshot } = await windowShowingTheNote(protectedNotes, noteId);
    const { generation } = await protectedNotes.status(JOURNAL);
    const status = vi.spyOn(protectedNotes, 'status').mockResolvedValue({
      isSetUp: true,
      isUnlocked: false,
      canUnlockOnThisPc: false,
      isReencrypting: false,
      generation: generation + 100,
    });
    await controller.execute({ kind: 'forgetProtectedOnThisPc' });
    expect(snapshot().protectedNotes?.state).toBe('locked');
    expect(tabNamesOf(snapshot())).toEqual(['Bank details']);
    status.mockRejectedValue(new Error('the folder cannot be read'));

    protectedNotes.announceLockAt(['e:\\journal', 'e:\\travel'], generation + 1);

    await vi.waitFor(() => expect(tabNamesOf(snapshot())).toEqual([]));
  });
});
