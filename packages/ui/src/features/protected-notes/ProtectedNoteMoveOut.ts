import type { ViewerSession } from '@mdx/core';
import type { MessageKey } from '@mdx/i18n';
import { ProtectedNotesError, type ProtectedNotesFailure, type ProtectedNotesPort } from '@mdx/platform';
import type { ChangeableSection, ShowNotice } from './ProtectedNoteMoves';

export interface MovableNote {
  readonly noteId: string;
  readonly title: string;
  readonly canonicalKey: string;
}

export interface ProtectedNoteMoveOutDependencies {
  readonly session: ViewerSession;
  readonly protectedNotes: ProtectedNotesPort;
  readonly showNotice: ShowNotice;
  readonly noticesFromNow: () => ShowNotice;
  readonly hasUnsavedEdits: (canonicalKey: string) => boolean;
  /** The section only while it is unlocked and no folder warning waits. */
  readonly changeableSection: () => ChangeableSection | undefined;
  readonly listedNote: (noteId: string) => MovableNote | undefined;
  readonly openNote: (noteId: string) => Promise<unknown>;
  readonly relistNotes: (section: ChangeableSection) => Promise<void>;
  /** The note is gone from under its key, so nothing may lead back to it. */
  readonly onDocumentGone: (canonicalKey: string) => void;
  /** A plain note appeared, so the notes tree is read again. */
  readonly onNotesChanged: () => void;
  readonly onChange: () => void;
}

const MOVE_OUT_PROBLEMS: Partial<Record<ProtectedNotesFailure, MessageKey>> = {
  protectedNoteChanged: 'protectedNotes.moveOut.noteChanged',
  protectedNoteChangedCopyKept: 'protectedNotes.moveOut.changedCopyKept',
};

/** Writes a protected note out as a plain note after the user confirms it will not be encrypted. */
export class ProtectedNoteMoveOut {
  private asked: MovableNote | undefined;
  private movingId: string | undefined;
  private showMoveNotice: ShowNotice = () => undefined;

  constructor(private readonly dependencies: ProtectedNoteMoveOutDependencies) {}

  askedTitle(): string | undefined {
    return this.asked?.title;
  }

  /** Drops an unanswered question; a move already running goes on. */
  forget(): void {
    this.asked = undefined;
  }

  /** Whether the note may be opened; while it moves out the user is told to wait instead. */
  allowsOpening(noteId: string): boolean {
    const note = this.dependencies.listedNote(noteId);
    if (noteId !== this.movingId || !note) return true;
    this.dependencies.showNotice('protectedNotes.moveOut.inProgress', { name: note.title });
    return false;
  }

  show(noteId: string): void {
    const note = this.dependencies.listedNote(noteId);
    if (this.movingId !== undefined || !note || !this.dependencies.changeableSection()) return;
    if (this.isRefusedForUnsavedEdits(note, this.dependencies.showNotice)) return;
    this.asked = note;
    this.dependencies.onChange();
  }

  cancel(): void {
    this.asked = undefined;
    this.dependencies.onChange();
  }

  async confirm(): Promise<void> {
    const note = this.asked;
    const section = this.dependencies.changeableSection();
    this.asked = undefined;
    this.dependencies.onChange();
    if (!note || !section || this.movingId !== undefined) return;
    this.movingId = note.noteId;
    this.showMoveNotice = this.dependencies.noticesFromNow();
    let shouldReopen = false;
    try {
      if (await this.isReadyToMove(section, note)) shouldReopen = await this.moveAway(section, note);
    } finally {
      this.movingId = undefined;
    }
    if (shouldReopen && this.isStillChangeable(section)) await this.dependencies.openNote(note.noteId);
    this.dependencies.onChange();
  }

  /** Other windows save their edits first, so the plain note is written from the latest text. */
  private async isReadyToMove(section: ChangeableSection, note: MovableNote): Promise<boolean> {
    const { protectedNotes } = this.dependencies;
    const isEverythingSaved = await protectedNotes.saveBeforeLock(section.path).catch(() => false);
    if (!isEverythingSaved) {
      this.showMoveNotice('protectedNotes.moveOut.unsavedElsewhere', { name: note.title });
      return false;
    }
    if (!this.isStillChangeable(section)) {
      // The section may have been left meanwhile, so the note is not named.
      this.dependencies.showNotice('protectedNotes.moveOut.notStarted');
      return false;
    }
    return !this.isRefusedForUnsavedEdits(note, this.showMoveNotice);
  }

  /** The note's tab closes first; resolves to whether a tab closed for a move that then failed. */
  private async moveAway(section: ChangeableSection, note: MovableNote): Promise<boolean> {
    const { session, relistNotes, onNotesChanged } = this.dependencies;
    const wasOpen = session.currentState().tabStrip.isOpen(note.canonicalKey);
    if (wasOpen) session.updateTabs((tabStrip) => tabStrip.close(note.canonicalKey));
    const hasMoved = await this.writeOut(section, note);
    if (hasMoved) await this.forgetProtectedNote(note);
    // A stopped move can leave a plain copy behind, so the tree is read again either way.
    onNotesChanged();
    await relistNotes(section);
    return wasOpen && !hasMoved;
  }

  private async writeOut(section: ChangeableSection, note: MovableNote): Promise<boolean> {
    const { protectedNotes } = this.dependencies;
    const { noteId, title } = note;
    try {
      const written = await protectedNotes.moveOut(section.path, {
        noteId,
        intoFolder: section.path,
        isConfirmed: true,
      });
      if (written.isProtectedCopyKept)
        this.showMoveNotice('protectedNotes.moveOut.protectedCopyKept', {
          name: title,
          path: written.note.displayPath,
        });
      return true;
    } catch (error) {
      const failure = error instanceof ProtectedNotesError ? error.failure : undefined;
      this.showMoveNotice((failure && MOVE_OUT_PROBLEMS[failure]) ?? 'protectedNotes.moveOut.failed', {
        name: title,
      });
      return false;
    }
  }

  private async forgetProtectedNote({ canonicalKey }: MovableNote): Promise<void> {
    const { session, onDocumentGone } = this.dependencies;
    // No stored list ever names a protected note, so a workspace that cannot be saved keeps nothing.
    await session.forgetDocument(canonicalKey).catch(() => undefined);
    onDocumentGone(canonicalKey);
    await forgetRendersOf(canonicalKey);
  }

  private isStillChangeable(section: ChangeableSection): boolean {
    return this.dependencies.changeableSection()?.key === section.key;
  }

  private isRefusedForUnsavedEdits({ canonicalKey, title }: MovableNote, showNotice: ShowNotice): boolean {
    if (!this.dependencies.hasUnsavedEdits(canonicalKey)) return false;
    showNotice('notes.tree.saveFirst', { name: title });
    return true;
  }
}

async function forgetRendersOf(canonicalKey: string): Promise<void> {
  try {
    const { SHARED_RENDER_CACHE } = await import('@mdx/editor');
    SHARED_RENDER_CACHE.forgetDocument(canonicalKey);
  } catch {
    // Nothing was rendered into the cache when the editor's code cannot load.
  }
}
