import { noteNameOf, type ViewerSession } from '@mdx/core';
import type { MessageKey } from '@mdx/i18n';
import {
  ProtectedNotesError,
  type DocumentLocation,
  type ProtectedNotesFailure,
  type ProtectedNotesPort,
} from '@mdx/platform';

/** The notes location's folder and canonical key, while its protected section can be changed. */
export interface ChangeableSection {
  readonly path: string;
  readonly key: string;
}

export type ShowNotice = (key: MessageKey, values?: Readonly<Record<string, string>>) => void;

export interface ProtectedNoteMovesDependencies {
  readonly session: ViewerSession;
  readonly protectedNotes: ProtectedNotesPort;
  readonly showNotice: ShowNotice;
  /** For an operation starting now: once the section locks or is left, its notices name nothing. */
  readonly noticesFromNow: () => ShowNotice;
  readonly hasUnsavedEdits: (canonicalKey: string) => boolean;
  /** The section only while it is unlocked and no folder warning waits. */
  readonly changeableSection: () => ChangeableSection | undefined;
  readonly relistNotes: (section: ChangeableSection) => Promise<void>;
  /** The note is gone from under its path, so nothing may lead back to it. */
  readonly onDocumentGone: (canonicalKey: string) => void;
  /** The plain notes changed, so the notes tree is read again. */
  readonly onNotesChanged: () => void;
  readonly onChange: () => void;
}

const MOVE_IN_PROBLEMS: Partial<Record<ProtectedNotesFailure, MessageKey>> = {
  plainNoteChanged: 'protectedNotes.moveIn.plainNoteChanged',
  plainNoteChangedCopyKept: 'protectedNotes.moveIn.changedCopyKept',
  noteOpenElsewhere: 'protectedNotes.moveIn.openElsewhere',
};

/** How a confirmed move ended; the ones that start with `moved` leave the note in the section. */
type MoveInOutcome = 'moved' | 'movedIndexKept' | 'movedPlainCopyKept' | 'stoppedCopyKept' | 'notMoved';

/** What to say when a workspace could not be cleared; a plain file left on disk matters more. */
const LISTS_KEPT_NOTICES: Partial<Record<MoveInOutcome, MessageKey>> = {
  moved: 'protectedNotes.moveIn.listsKept',
  movedIndexKept: 'protectedNotes.moveIn.listsAndIndexKept',
};

/** Moves a plain note into the protected section after the user confirms what stays behind. */
export class ProtectedNoteMoves {
  private movingIn: DocumentLocation | undefined;
  private isMoving = false;

  private showMoveNotice: ShowNotice = () => undefined;

  constructor(private readonly dependencies: ProtectedNoteMovesDependencies) {}

  movingInName(): string | undefined {
    return this.movingIn?.fileName;
  }

  /** Drops an unanswered question; a move already running goes on. */
  forget(): void {
    this.movingIn = undefined;
  }

  showMoveIn(note: DocumentLocation): void {
    if (this.isMoving || !this.dependencies.changeableSection() || this.isRefusedForUnsavedEdits(note))
      return;
    this.movingIn = note;
    this.dependencies.onChange();
  }

  cancelMoveIn(): void {
    this.movingIn = undefined;
    this.dependencies.onChange();
  }

  async confirmMoveIn(): Promise<void> {
    const note = this.movingIn;
    const section = this.dependencies.changeableSection();
    this.movingIn = undefined;
    this.dependencies.onChange();
    if (!note || !section || this.isRefusedForUnsavedEdits(note)) return;
    this.isMoving = true;
    this.showMoveNotice = this.dependencies.noticesFromNow();
    try {
      await this.moveAway(section, note);
    } finally {
      this.isMoving = false;
    }
    this.dependencies.onNotesChanged();
    this.dependencies.onChange();
  }

  /** The note stays closed while it moves, so no editor holds its plain text once the file is gone. */
  private async moveAway(section: ChangeableSection, note: DocumentLocation): Promise<void> {
    const { session, relistNotes } = this.dependencies;
    const workspaceId = session.shownWorkspace()?.id;
    const wasOpen = session.currentState().tabStrip.isOpen(note.canonicalKey);
    const release = session.holdDocumentClosed(note.canonicalKey);
    let outcome: MoveInOutcome;
    try {
      this.closeTabOf(note);
      outcome = await this.moveIn(section, note);
      if (hasMoved(outcome)) await this.forgetPlainNote(note, outcome);
    } finally {
      release();
    }
    if (outcome !== 'notMoved') await relistNotes(section);
    const isStillShown = session.shownWorkspace()?.id === workspaceId;
    if (!hasMoved(outcome) && wasOpen && isStillShown)
      await session.openDocument(note.displayPath).catch(() => undefined);
  }

  /** The note's name is now a protected title, so nothing kept outside the section names it. */
  private async forgetPlainNote(note: DocumentLocation, outcome: MoveInOutcome): Promise<void> {
    const { session } = this.dependencies;
    await session.forgetDocument(note.canonicalKey).catch(() => {
      const notice = LISTS_KEPT_NOTICES[outcome];
      if (notice) this.showMoveNotice(notice, { fileName: note.fileName });
    });
    this.dependencies.onDocumentGone(note.canonicalKey);
    await forgetRenders();
  }

  private closeTabOf({ canonicalKey }: DocumentLocation): void {
    const { session } = this.dependencies;
    if (session.currentState().tabStrip.isOpen(canonicalKey))
      session.updateTabs((tabStrip) => tabStrip.close(canonicalKey));
  }

  private async moveIn(section: ChangeableSection, note: DocumentLocation): Promise<MoveInOutcome> {
    const { protectedNotes } = this.dependencies;
    const { fileName, displayPath } = note;
    try {
      const { isPlainCopyKept, isIndexCopyKept } = await protectedNotes.moveIn(section.path, {
        notePath: displayPath,
        intoFolder: '',
        isConfirmed: true,
      });
      if (isPlainCopyKept) {
        this.showMoveNotice('protectedNotes.moveIn.plainCopyKept', { fileName, path: displayPath });
        return 'movedPlainCopyKept';
      }
      if (!isIndexCopyKept) return 'moved';
      this.showMoveNotice('protectedNotes.moveIn.indexKept', { fileName });
      return 'movedIndexKept';
    } catch (error) {
      const failure = error instanceof ProtectedNotesError ? error.failure : undefined;
      this.showMoveNotice((failure && MOVE_IN_PROBLEMS[failure]) ?? 'protectedNotes.moveIn.failed', {
        fileName,
      });
      return failure === 'plainNoteChangedCopyKept' ? 'stoppedCopyKept' : 'notMoved';
    }
  }

  private isRefusedForUnsavedEdits(note: DocumentLocation): boolean {
    if (!this.dependencies.hasUnsavedEdits(note.canonicalKey)) return false;
    this.dependencies.showNotice('notes.tree.saveFirst', { name: noteNameOf(note.fileName) });
    return true;
  }
}

function hasMoved(outcome: MoveInOutcome): boolean {
  return outcome.startsWith('moved');
}

/** Formula and diagram renders are keyed by their source alone, so the whole cache goes. */
async function forgetRenders(): Promise<void> {
  try {
    const { SHARED_RENDER_CACHE } = await import('@mdx/editor');
    SHARED_RENDER_CACHE.clear();
  } catch {
    // Nothing was rendered into the cache when the editor's code cannot load.
  }
}
