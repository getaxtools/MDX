import { notesLocationOf, type ViewerSession } from '@mdx/core';
import type { MessageKey } from '@mdx/i18n';
import {
  ProtectedNotesError,
  isProtectedNoteIn,
  protectedNoteLocation,
  type DocumentLocation,
  type OpenedDocument,
  type ProtectedFolderWarning,
  type ProtectedNoteText,
  type ProtectedNotesFailure,
  type ProtectedNotesPort,
  type ProtectedStatus,
  type UnlockResult,
} from '@mdx/platform';
import { namelessLeftoverOf } from './OwedLeftoverWarnings';
import { ProtectedNoteMoveOut } from './ProtectedNoteMoveOut';
import { ProtectedNoteMoves } from './ProtectedNoteMoves';
import { ProtectedNoteSearch } from './ProtectedNoteSearch';
import { ProtectedPictures } from './ProtectedPictures';
import { ProtectedPictureUrls, type PictureObjectUrls } from './ProtectedPictureUrls';
import { ProtectedSectionBackups } from './ProtectedSectionBackups';
import type { ProtectedNotesCommand } from './protectedNotesCommands';

/** `lockedUnknown`: locking failed and the section could not be read after it, so nothing of it is told. */
export type ProtectedSectionState = 'notSetUp' | 'locked' | 'lockedUnknown' | 'unlocked';

export interface ProtectedNoteListing {
  readonly noteId: string;
  readonly title: string;
  /** The key of the note's tab, to mark the note that is shown. */
  readonly canonicalKey: string;
}

/** The protected section of the shown Notes workspace. */
export interface ProtectedNotesView {
  readonly state: ProtectedSectionState;
  readonly canUnlockOnThisPc: boolean;
  /** Empty while a folder warning waits for the user. */
  readonly notes: readonly ProtectedNoteListing[];
  /** A password is being checked, which takes a moment on purpose. */
  readonly isBusy: boolean;
  /** Shown only during set-up while the section is unlocked, until the user has typed its end back. */
  readonly recoveryKey?: string;
  /** The section locked before its recovery key was confirmed; unlocking shows the key again. */
  readonly isRecoveryKeyCovered?: boolean;
  readonly setUpProblem?: MessageKey;
  readonly unlockProblem?: MessageKey;
  /** The folder looks older than this PC last saw it; the notes stay hidden until the user keeps it. */
  readonly folderWarning?: ProtectedFolderWarning;
  /** Some edits could not be saved before a lock the user asked for, so the user chooses. */
  readonly isAskingToLock?: boolean;
  /** The search typed in the unlocked section; `foundNotes` is undefined while it is under way. */
  readonly search?: {
    readonly query: string;
    readonly foundNotes?: readonly ProtectedNoteListing[];
  };
  /** The file name of a plain note waiting for the user to confirm its move into the section. */
  readonly movingIn?: string;
  /** The title of a protected note waiting for the user to confirm its move out of the section. */
  readonly movingOut?: string;
}

export interface ProtectedNotesActionsDependencies {
  readonly session: ViewerSession;
  readonly protectedNotes: ProtectedNotesPort;
  /** The native side checks which workspace the window shows, so it must have heard the last report. */
  readonly whenWindowReported: () => Promise<void>;
  readonly showSetUpDialog: () => void;
  readonly closeSetUpDialog: () => void;
  readonly showNotice: (key: MessageKey, values?: Readonly<Record<string, string>>) => void;
  /** Takes away whatever names notes of the section; a warning still owed is said without the name. */
  readonly dismissSectionNotice: () => void;
  /** Saves the unsaved edits of this window's protected notes before a lock; false when one was not saved. */
  readonly saveProtectedEdits: () => Promise<boolean>;
  /** Whether this window still has unsaved edits of protected notes. */
  readonly hasUnsavedProtectedEdits: () => boolean;
  /** Starts editing the active document, as a new note is opened for typing. */
  readonly startEditing: () => void;
  readonly hasUnsavedEdits: (canonicalKey: string) => boolean;
  /** A note moved into or out of the section, so nothing may lead back to where it was. */
  readonly onDocumentGone: (canonicalKey: string) => void;
  /** A plain note moved into the section, so the notes tree is read again. */
  readonly onNotesChanged: () => void;
  /** Waits before a password is tried again; a real timer unless a test sets it. */
  readonly wait: (delayMs: number) => Promise<void>;
  readonly now: () => number;
  /** Makes in-memory addresses for the section's pictures. */
  readonly objectUrls: PictureObjectUrls;
  /** A picture of the section is ready to show. */
  readonly onPicturesLoaded: () => void;
  readonly onChange: () => void;
}

interface ShownSection {
  /** The notes location's folder, as the native side is asked about it. */
  readonly path: string;
  /** The notes location's canonical key, which names the section's notes in tab keys. */
  readonly key: string;
}

type ReadOutcome = 'shown' | 'outdated' | 'failed';

type ProblemKeys = Partial<Record<ProtectedNotesFailure, MessageKey>>;

/** After this many wrong passwords in a row, each next try waits first. */
export const WRONG_PASSWORDS_BEFORE_DELAY = 3;
export const RETRY_DELAY_MS = 1_000;

const SET_UP_PROBLEMS: ProblemKeys = {
  passwordTooShort: 'protectedNotes.setUp.tooShort',
  alreadySetUp: 'protectedNotes.setUp.alreadySetUp',
  notEnoughMemory: 'protectedNotes.notEnoughMemory',
};
const UNLOCK_PROBLEMS: ProblemKeys = {
  wrongPassword: 'protectedNotes.unlock.wrongPassword',
  notRemembered: 'protectedNotes.unlock.notRemembered',
  notEnoughMemory: 'protectedNotes.notEnoughMemory',
  tampered: 'protectedNotes.unlock.damaged',
};
const RECOVERY_PROBLEMS: ProblemKeys = {
  ...UNLOCK_PROBLEMS,
  wrongPassword: 'protectedNotes.unlock.wrongRecoveryKey',
  invalidRequest: 'protectedNotes.unlock.wrongRecoveryKey',
  passwordTooShort: 'protectedNotes.setUp.tooShort',
};
const OPEN_PROBLEMS: ProblemKeys = { tampered: 'protectedNotes.open.damaged' };
/**
 * Set-up, unlock and the notes of the shown Notes workspace's protected section. Its notes open only
 * as protected tabs, from text the section decrypted, and are saved only back into it.
 */
export class ProtectedNotesActions {
  private section: ShownSection | undefined;
  private status: ProtectedStatus | undefined;
  private notes: readonly ProtectedNoteListing[] = [];
  private isBusy = false;
  /** Recovery keys not confirmed yet, by section: kept for this session, shown only while unlocked. */
  private readonly unconfirmedRecoveryKeys = new Map<string, string>();
  private setUpProblem: MessageKey | undefined;
  private unlockProblem: MessageKey | undefined;
  private wrongPasswordsInARow = 0;
  private unlockingKey: string | undefined;
  private isAskingToLock = false;
  /** Goes up whenever the section locks or is left. */
  private lockCount = 0;
  /** The newest generation the native side gave each section; an answer or announcement older than it is not applied. */
  private readonly appliedGenerations = new Map<string, number>();
  /** Unlocks answered, by section; what was asked of a section before one cannot tell of it. */
  private readonly answeredUnlocks = new Map<string, number>();
  /** The newest read still under way; an older one ending, even of the same section, leaves it. */
  private pendingRead: symbol | undefined;
  private isReadUnknown = false;
  private forgettingRenders: Promise<void> = Promise.resolve();
  private readonly moves: ProtectedNoteMoves;
  private readonly moveOut: ProtectedNoteMoveOut;
  /** Seals pasted and dropped pictures into the shown section. */
  readonly pictures: ProtectedPictures;
  /** Shows the section's pictures from memory, never from a file. */
  readonly pictureUrls: ProtectedPictureUrls;
  private readonly search: ProtectedNoteSearch;
  private readonly backups: ProtectedSectionBackups;

  constructor(private readonly dependencies: ProtectedNotesActionsDependencies) {
    const { protectedNotes, showNotice, onChange } = dependencies;
    this.moves = new ProtectedNoteMoves(this.moveDependencies());
    this.moveOut = new ProtectedNoteMoveOut({
      ...this.moveDependencies(),
      listedNote: (noteId) => this.notes.find((note) => note.noteId === noteId),
      openNote: (noteId) => this.openNote(noteId),
    });
    this.pictureUrls = new ProtectedPictureUrls({
      protectedNotes,
      changeableSection: () => this.changeableSection(),
      shownNoteKey: () => dependencies.session.currentState().tabStrip.activeTab()?.location.canonicalKey,
      objectUrls: dependencies.objectUrls,
      onChange: dependencies.onPicturesLoaded,
    });
    this.pictures = new ProtectedPictures({
      protectedNotes,
      changeableSection: () => this.changeableSection(),
      showNotice,
      noticesFromNow: () => this.noticesFromNow(),
      now: () => new Date(dependencies.now()),
      onSealed: () => this.pictureUrls.relist(),
    });
    this.search = new ProtectedNoteSearch({
      protectedNotes,
      changeableSection: () => this.changeableSection(),
      showNotice,
      onChange,
    });
    this.backups = new ProtectedSectionBackups({
      protectedNotes,
      idleSection: () => this.idleSection(),
      whileBusy: (work) => this.whileBusy(work),
      readAgain: () => this.refresh(),
      showNotice,
    });
  }

  view(): ProtectedNotesView | undefined {
    const { status } = this;
    if (!status || this.section?.key !== this.shownSection()?.key) return undefined;
    return {
      ...this.stateAndNotes(status),
      canUnlockOnThisPc: status.canUnlockOnThisPc,
      isBusy: this.isBusy,
      ...this.recoveryKeyPart(status),
      ...(this.setUpProblem === undefined ? {} : { setUpProblem: this.setUpProblem }),
      ...(this.unlockProblem === undefined ? {} : { unlockProblem: this.unlockProblem }),
      ...(this.folderWarning === undefined ? {} : { folderWarning: this.folderWarning }),
      ...(this.isAskingToLock ? { isAskingToLock: true } : {}),
      ...this.searchPart(),
      ...this.movingPart(),
    };
  }

  private stateAndNotes(status: ProtectedStatus): Pick<ProtectedNotesView, 'state' | 'notes'> {
    if (this.isReadUnknown) return { state: 'lockedUnknown', notes: [] };
    return { state: stateOf(status), notes: this.folderWarning ? [] : this.notes };
  }

  /** Follows sections locking in any window, whose notes then close here too; returns how to stop. */
  start(): () => void {
    const { protectedNotes, saveProtectedEdits } = this.dependencies;
    const stopFollowingLocks = protectedNotes.onLocked(
      (locationKeys, generation) => void this.followLock(locationKeys, generation),
    );
    const stopSavingBeforeLocks = protectedNotes.onLockRequested(() => saveProtectedEdits());
    return () => {
      stopFollowingLocks();
      stopSavingBeforeLocks();
    };
  }

  /** Reads the section again when another workspace is shown, or when it could not be read before. */
  async refreshIfChanged(): Promise<void> {
    const shown = this.shownSection();
    const isKnown = this.status !== undefined || this.pendingRead !== undefined;
    if (shown?.key === this.section?.key && (isKnown || shown === undefined)) return;
    await this.refresh();
  }

  async run(command: ProtectedNotesCommand): Promise<void> {
    const runner = this.commandRunners[command.kind] as (
      command: ProtectedNotesCommand,
    ) => Promise<void> | void;
    await runner(command);
  }

  private readonly commandRunners: {
    readonly [Kind in ProtectedNotesCommand['kind']]: (
      command: Extract<ProtectedNotesCommand, { kind: Kind }>,
    ) => Promise<void> | void;
  } = {
    showProtectedSetUp: () => this.showSetUp(),
    setUpProtectedSection: ({ password }) => this.setUp(password),
    finishProtectedSetUp: () => this.finishSetUp(),
    unlockProtectedSection: ({ password, shouldRemember }) =>
      this.unlock(
        (path) => this.dependencies.protectedNotes.unlock(path, password, shouldRemember),
        UNLOCK_PROBLEMS,
      ),
    unlockProtectedOnThisPc: () =>
      this.unlock((path) => this.dependencies.protectedNotes.unlockOnThisPc(path), UNLOCK_PROBLEMS),
    unlockProtectedWithRecoveryKey: ({ recoveryKey, newPassword }) =>
      this.unlock(
        (path) => this.dependencies.protectedNotes.unlockWithRecoveryKey(path, { recoveryKey, newPassword }),
        RECOVERY_PROBLEMS,
      ),
    acceptProtectedFolder: () => this.acceptFolder(),
    forgetProtectedOnThisPc: () => this.forgetThisPc(),
    openProtectedNote: async ({ noteId }) => {
      await this.openNote(noteId);
    },
    createProtectedNote: ({ title }) => this.createNote(title),
    searchProtectedNotes: ({ query }) => this.search.search(query),
    lockProtectedNotes: () => this.lock(),
    retryProtectedRead: () => this.retryRead(),
    lockAllProtectedNotes: () => this.lockAllFromUnknown(),
    confirmProtectedLock: () => this.confirmLock(),
    cancelProtectedLock: () => this.cancelLock(),
    showProtectedMoveIn: ({ note }) => this.moves.showMoveIn(note),
    confirmProtectedMoveIn: () => this.moves.confirmMoveIn(),
    cancelProtectedMoveIn: () => this.moves.cancelMoveIn(),
    showProtectedMoveOut: ({ noteId }) => this.moveOut.show(noteId),
    confirmProtectedMoveOut: () => this.moveOut.confirm(),
    cancelProtectedMoveOut: () => this.moveOut.cancel(),
    backUpProtectedNotes: () => this.backups.backUp(),
    restoreProtectedBackup: () => this.backups.restore(),
  };

  private moveDependencies() {
    return {
      ...this.dependencies,
      changeableSection: () => this.changeableSection(),
      relistNotes: (section: ShownSection) => this.relistAfterMove(section),
      noticesFromNow: () => this.noticesFromNow(),
    };
  }

  private movingPart(): Pick<ProtectedNotesView, 'movingIn' | 'movingOut'> {
    const movingIn = this.moves.movingInName();
    const movingOut = this.moveOut.askedTitle();
    return {
      ...(movingIn === undefined ? {} : { movingIn }),
      ...(movingOut === undefined ? {} : { movingOut }),
    };
  }

  private searchPart(): Pick<ProtectedNotesView, 'search'> {
    const query = this.search.query();
    if (query.trim() === '' || !this.changeableSection()) return {};
    const foundIds = this.search.foundIds();
    if (!foundIds) return { search: { query } };
    return { search: { query, foundNotes: this.notes.filter((note) => foundIds.has(note.noteId)) } };
  }

  /** The native side holds the warning, so every window reads the same one with the section's status. */
  private get folderWarning(): ProtectedFolderWarning | undefined {
    return this.status?.isUnlocked === true ? this.status.folderWarning : undefined;
  }

  private changeableSection(): ShownSection | undefined {
    const { section } = this;
    const isChangeable = this.status?.isUnlocked === true && this.folderWarning === undefined;
    return section && isChangeable ? section : undefined;
  }

  private idleSection(): { path: string; isSetUp: boolean; isUnlocked: boolean } | undefined {
    const { section, status } = this;
    const isShown = section?.key === this.shownSection()?.key;
    if (!section || !status || !isShown || this.isBusy) return undefined;
    return { path: section.path, isSetUp: status.isSetUp, isUnlocked: status.isUnlocked };
  }

  private recoveryKeyPart(
    status: ProtectedStatus,
  ): Pick<ProtectedNotesView, 'recoveryKey' | 'isRecoveryKeyCovered'> {
    const recoveryKey = this.section ? this.unconfirmedRecoveryKeys.get(this.section.key) : undefined;
    if (recoveryKey === undefined) return {};
    return status.isUnlocked ? { recoveryKey } : { isRecoveryKeyCovered: true };
  }

  private async refresh(): Promise<void> {
    const shown = this.shownSection();
    if (shown?.key !== this.section?.key) this.forgetSection();
    this.section = shown;
    if (shown) await this.readSection(shown);
    this.offerUnconfirmedRecoveryKey();
    this.dependencies.onChange();
  }

  /** Set-up waits for its recovery key to be confirmed, so the key shows again once its section is unlocked. */
  private offerUnconfirmedRecoveryKey(): void {
    const { section } = this;
    if (section && this.status?.isUnlocked === true && this.unconfirmedRecoveryKeys.has(section.key)) {
      this.dependencies.showSetUpDialog();
    }
  }

  /** Another workspace is shown; an unfinished set-up waits, and the user is told it does. */
  private forgetSection(): void {
    this.leaveContent();
    if (this.section && this.unconfirmedRecoveryKeys.has(this.section.key)) {
      this.dependencies.closeSetUpDialog();
      this.dependencies.showNotice('protectedNotes.setUp.unfinished');
    }
    this.status = undefined;
    this.isReadUnknown = false;
    this.notes = [];
    this.search.forget();
    this.pictureUrls.forget();
    this.setUpProblem = undefined;
    this.unlockProblem = undefined;
    if (this.isAskingToLock) this.dependencies.showNotice('protectedNotes.lock.leftUnlocked');
    this.isAskingToLock = false;
    this.wrongPasswordsInARow = 0;
    this.moves.forget();
    this.moveOut.forget();
  }

  /**
   * A section that cannot be read stays unknown and is read again on the next change. Tells whether the
   * answer is now shown, a newer change made it outdated, or the read failed.
   */
  private async readSection(section: ShownSection): Promise<ReadOutcome> {
    // Reading a section that was left would lose track of the shown section's pending read.
    if (this.section !== section) return 'outdated';
    const read = Symbol('section read');
    this.pendingRead = read;
    const { lockCount } = this;
    const wasUnlockedSince = this.watchForUnlocks(section);
    // A lock, switch or unlock meanwhile reads again, so what was asked before it is thrown away.
    const isOutdated = () => this.section !== section || lockCount !== this.lockCount || wasUnlockedSince();
    try {
      await this.dependencies.whenWindowReported();
      const status = await this.dependencies.protectedNotes.status(section.path);
      if (this.isOlderThanApplied(section.key, status.generation)) return this.readFailed(isOutdated);
      const isListable = status.isUnlocked && status.folderWarning === undefined;
      const notes = isListable ? await this.listNotes(section) : [];
      if (isOutdated()) return 'outdated';
      if (this.isOlderThanApplied(section.key, status.generation)) return this.readFailed(isOutdated);
      const shownStatus = this.statusToShow(section, status);
      this.isReadUnknown = false;
      this.showStatus(shownStatus);
      this.showListing(shownStatus.isUnlocked ? notes : []);
      this.noteGeneration(section.key, status.generation);
      return 'shown';
    } catch {
      return this.readFailed(isOutdated);
    } finally {
      if (this.pendingRead === read) this.pendingRead = undefined;
    }
  }

  private readFailed(isOutdated: () => boolean): ReadOutcome {
    if (isOutdated()) return 'outdated';
    if (this.status === undefined) this.section = undefined;
    return 'failed';
  }

  private isOlderThanApplied(key: string, generation: number): boolean {
    return generation < (this.appliedGenerations.get(key) ?? 0);
  }

  private noteGeneration(key: string, generation: number): void {
    this.appliedGenerations.set(key, Math.max(generation, this.appliedGenerations.get(key) ?? 0));
  }

  /** A read may learn of a lock before it is announced, and by then nothing may be named. */
  private showStatus(status: ProtectedStatus): void {
    if (this.status?.isUnlocked === true && !status.isUnlocked) this.leaveContent();
    this.status = status;
  }

  /** A folder warning may come with an unlock's answer, so until then its section counts as locked. */
  private statusToShow({ key }: ShownSection, status: ProtectedStatus): ProtectedStatus {
    return this.unlockingKey === key ? { ...status, isUnlocked: false } : status;
  }

  /** A section locked or left meanwhile keeps the listing its own lock or switch gave it. */
  private async relistAfterMove(section: ShownSection): Promise<void> {
    const { lockCount } = this;
    const notes = await this.listNotes(section).catch(() => undefined);
    if (notes && this.section?.key === section.key && !this.wasLockedOrLeftSince(lockCount))
      this.showListing(notes);
  }

  /** Only a listing that is kept has the pictures listed again; one thrown away disturbs nothing. */
  private showListing(notes: readonly ProtectedNoteListing[]): void {
    this.notes = notes;
    this.pictureUrls.relist();
  }

  private async listNotes(section: ShownSection): Promise<ProtectedNoteListing[]> {
    const summaries = await this.dependencies.protectedNotes.list(section.path);
    return summaries
      .filter((summary) => summary.kind === 'note')
      .map(({ noteId, title }) => ({
        noteId,
        title,
        canonicalKey: protectedNoteLocation(section.key, noteId, title).canonicalKey,
      }))
      .sort((first, second) => first.title.localeCompare(second.title));
  }

  private showSetUp(): void {
    if (!this.section || this.status?.isSetUp !== false) return;
    this.setUpProblem = undefined;
    this.dependencies.showSetUpDialog();
  }

  private async setUp(password: string): Promise<void> {
    const { section } = this;
    if (!section || this.isBusy || this.status?.isSetUp !== false) return;
    await this.whileBusy(async () => {
      this.setUpProblem = undefined;
      try {
        const { recoveryKey } = await this.dependencies.protectedNotes.setUp(section.path, password);
        this.unconfirmedRecoveryKeys.set(section.key, recoveryKey);
        await this.readNewSection(section);
      } catch (error) {
        if (this.section?.key !== section.key) return;
        this.setUpProblem = problemOf(error, SET_UP_PROBLEMS, 'protectedNotes.setUp.failed');
      }
    });
  }

  /** Every section may have locked during the set-up, so it counts as locked until it says otherwise. */
  private async readNewSection({ key }: ShownSection): Promise<void> {
    // Left and shown again meanwhile, the section is a new object that may have been read too early.
    const shown = this.section;
    if (shown?.key !== key) return;
    this.status = {
      isSetUp: true,
      isUnlocked: false,
      canUnlockOnThisPc: false,
      isReencrypting: false,
      generation: this.appliedGenerations.get(key) ?? 0,
    };
    await this.readSection(shown);
    this.offerUnconfirmedRecoveryKey();
  }

  /** The user typed the end of the recovery key back, so it is never shown again. */
  private async finishSetUp(): Promise<void> {
    const { section } = this;
    if (!section || this.status?.isUnlocked !== true || !this.unconfirmedRecoveryKeys.delete(section.key))
      return;
    this.dependencies.closeSetUpDialog();
    await this.refresh();
  }

  /** After the third wrong password in a row, each try waits a moment first. */
  private async unlock(
    attempt: (path: string) => Promise<UnlockResult>,
    problems: ProblemKeys,
  ): Promise<void> {
    const { section } = this;
    if (!section || this.isBusy || this.status?.isUnlocked !== false) return;
    await this.whileBusy(async () => {
      this.unlockProblem = undefined;
      try {
        if (this.wrongPasswordsInARow >= WRONG_PASSWORDS_BEFORE_DELAY)
          await this.dependencies.wait(RETRY_DELAY_MS);
        await this.attemptUnlock(section, attempt);
        // What else the answer says is only for its own section, which may not be shown any more.
        if (this.section?.key !== section.key) return;
        this.wrongPasswordsInARow = 0;
        await this.readSection(this.section);
        this.offerUnconfirmedRecoveryKey();
      } catch (error) {
        if (this.section?.key !== section.key) return;
        if (error instanceof ProtectedNotesError && error.failure === 'wrongPassword')
          this.wrongPasswordsInARow += 1;
        this.unlockProblem = problemOf(error, problems, 'protectedNotes.unlock.failed');
        // Shown again meanwhile, it was read as locked, though another window may have unlocked it.
        if (this.section !== section) await this.readSection(this.section);
      }
    });
  }

  private async attemptUnlock(
    section: ShownSection,
    attempt: (path: string) => Promise<UnlockResult>,
  ): Promise<void> {
    this.unlockingKey = section.key;
    try {
      const { generation } = await attempt(section.path);
      this.noteGeneration(section.key, generation);
      this.answeredUnlocks.set(section.key, this.answeredUnlocksOf(section) + 1);
    } finally {
      this.unlockingKey = undefined;
    }
  }

  private answeredUnlocksOf({ key }: ShownSection): number {
    return this.answeredUnlocks.get(key) ?? 0;
  }

  /** Tells whether an unlock of the section has answered since this call. */
  private watchForUnlocks(section: ShownSection): () => boolean {
    const answeredBefore = this.answeredUnlocksOf(section);
    return () => this.answeredUnlocksOf(section) !== answeredBefore;
  }

  /**
   * Only the folder warning's own button keeps the folder, which updates what this PC saw of it. The
   * warning goes once a read finds it gone, so the notes are listed only when the section allows it.
   */
  private async acceptFolder(): Promise<void> {
    const { section } = this;
    if (!section || this.folderWarning === undefined) return;
    const isKept = await this.dependencies.protectedNotes.acceptFolder(section.path).then(
      () => true,
      () => false,
    );
    await this.readSection(section);
    if (!isKept) this.tellFolderNotKept(section);
    this.dependencies.onChange();
  }

  /** An unlock in another window found a folder warning this window has not read yet; reading shows it. */
  private async showFolderWarningFoundElsewhere(section: ShownSection): Promise<void> {
    await this.readSection(section);
    if (this.section?.key === section.key)
      this.dependencies.showNotice('errors.protectedNotes.folderWarningPending');
    this.dependencies.onChange();
  }

  private tellFolderNotKept({ key }: ShownSection): void {
    if (this.section?.key === key && this.folderWarning !== undefined)
      this.dependencies.showNotice('protectedNotes.folderWarning.keepFailed');
  }

  private async forgetThisPc(): Promise<void> {
    const { section } = this;
    if (!section || this.status?.isUnlocked !== true) return;
    try {
      await this.dependencies.protectedNotes.forgetThisPc(section.path);
      await this.readSection(section);
      this.dependencies.showNotice('protectedNotes.unlock.forgotten');
    } catch {
      this.dependencies.showNotice('protectedNotes.unlock.forgetFailed');
    }
    this.dependencies.onChange();
  }

  /** The note's listing, unless a folder warning waits or the note is moving out. */
  private openableListing(noteId: string): ProtectedNoteListing | undefined {
    if (this.folderWarning !== undefined || !this.moveOut.allowsOpening(noteId)) return undefined;
    return this.notes.find((note) => note.noteId === noteId);
  }

  /** Resolves to whether the note is shown in its tab. */
  private async openNote(noteId: string): Promise<boolean> {
    const { section } = this;
    const listing = this.openableListing(noteId);
    if (!section || !listing) return false;
    const location = protectedNoteLocation(section.key, noteId, listing.title);
    const { session, protectedNotes } = this.dependencies;
    if (session.currentState().tabStrip.isOpen(location.canonicalKey)) {
      session.updateTabs((tabStrip) => tabStrip.openOrFocus(location));
      return true;
    }
    const { lockCount } = this;
    try {
      const opened = await protectedNotes.open(section.path, noteId);
      if (this.wasLockedOrLeftSince(lockCount) || this.section !== section) return false;
      // A move out may have started while the note was read.
      if (!this.openableListing(noteId)) return false;
      session.openProtectedNote(this.documentOf(location, opened), (text) =>
        this.saveNote(section, noteId, { ...opened, text }),
      );
      if (opened.isOlderCopy)
        this.dependencies.showNotice('protectedNotes.open.olderCopy', { name: listing.title });
      return true;
    } catch (error) {
      if (isFolderWarningPending(error)) await this.showFolderWarningFoundElsewhere(section);
      else this.reportOpenFailure(error, listing, lockCount);
      return false;
    }
  }

  /** The status still answers unlocked for a moment while a lock closes the section. */
  private wasLockedOrLeftSince(lockCountAtStart: number): boolean {
    return lockCountAtStart !== this.lockCount || this.status?.isUnlocked !== true;
  }

  /** Locked or left while the note was read, it must not be named any more. */
  private reportOpenFailure(error: unknown, { title }: ProtectedNoteListing, lockCountAtStart: number): void {
    if (lockCountAtStart !== this.lockCount) return;
    const key = problemOf(error, OPEN_PROBLEMS, 'protectedNotes.open.failed');
    this.dependencies.showNotice(key, { name: title });
  }

  private documentOf(location: DocumentLocation, opened: ProtectedNoteText): OpenedDocument {
    const { text, encoding, hasByteOrderMark, hasDecodingErrors, lineEnding } = opened;
    return {
      location,
      text,
      encoding,
      hasByteOrderMark,
      ...(hasDecodingErrors ? { hasDecodingErrors } : {}),
      lineEnding,
      modifiedAtMs: this.dependencies.now(),
    };
  }

  private async saveNote(section: ShownSection, noteId: string, note: ProtectedNoteText): Promise<void> {
    const { text, encoding, hasByteOrderMark } = note;
    await this.dependencies.protectedNotes.save(section.path, { noteId, text, encoding, hasByteOrderMark });
  }

  private async createNote(title: string): Promise<void> {
    const { section } = this;
    const trimmedTitle = title.trim();
    if (!section || trimmedTitle === '' || this.folderWarning !== undefined) return;
    const { lockCount } = this;
    try {
      const noteId = await this.dependencies.protectedNotes.create(section.path, {
        title: trimmedTitle,
        folder: '',
      });
      const notes = await this.listNotes(section);
      if (this.wasLockedOrLeftSince(lockCount)) return;
      this.showListing(notes);
      this.dependencies.onChange();
      if (await this.openNote(noteId)) this.dependencies.startEditing();
    } catch (error) {
      if (isFolderWarningPending(error)) await this.showFolderWarningFoundElsewhere(section);
      else this.dependencies.showNotice('protectedNotes.create.failed');
    }
  }

  /** Every window saves its edits of the section's notes first; when one could not, the user chooses. */
  private async lock(): Promise<void> {
    const { section } = this;
    if (!section || this.status?.isUnlocked !== true || this.isAskingToLock) return;
    const { lockCount } = this;
    const isEverythingSaved = await this.dependencies.protectedNotes
      .saveBeforeLock(section.path)
      .catch(() => false);
    if (isEverythingSaved) {
      await this.lockAskedFor(section);
      return;
    }
    if (this.wasLockedOrLeftSince(lockCount)) {
      this.tellLeftUnlocked(section);
      return;
    }
    this.isAskingToLock = true;
    this.dependencies.onChange();
  }

  /** A lock asked for before the section was left, and not carried out, is never dropped silently. */
  private tellLeftUnlocked({ key }: ShownSection): void {
    if (this.section?.key !== key) this.dependencies.showNotice('protectedNotes.lock.leftUnlocked');
  }

  private async confirmLock(): Promise<void> {
    const { section } = this;
    if (!section || !this.isAskingToLock) return;
    this.isAskingToLock = false;
    await this.lockAskedFor(section);
  }

  /** A lock asked for may fail after the section was left, which is told, not thrown. */
  private async lockAskedFor(section: ShownSection): Promise<void> {
    await this.lockNow(section).catch((error: unknown) => {
      if (this.section?.key === section.key) throw error;
      this.tellLeftUnlocked(section);
    });
  }

  private cancelLock(): void {
    this.isAskingToLock = false;
    this.dependencies.onChange();
  }

  /** Locks and closes the section's tabs, which forgets their text. */
  private lockNow(section: ShownSection): Promise<void> {
    const { protectedNotes } = this.dependencies;
    return this.lockNowBy(section, [() => protectedNotes.lock(section.path), () => protectedNotes.lockAll()]);
  }

  /**
   * Tries each way to lock in turn, as a lock that fails leaves the keys in memory. Fails with the first
   * failure when none locked.
   */
  private async lockNowBy(section: ShownSection, lockers: readonly (() => Promise<void>)[]): Promise<void> {
    const wasUnlockedSince = this.watchForUnlocks(section);
    let hasLocked = false;
    try {
      hasLocked = await tryEach(lockers);
    } finally {
      // An unlock answered meanwhile is newer than this lock, and so is its folder warning.
      const isStillLocked = hasLocked && !wasUnlockedSince();
      await (isStillLocked ? this.closeAsLocked(section) : this.closeNotesOf(section));
      const outcome = await this.readShownAgain(section);
      if (!hasLocked && outcome === 'failed') this.showReadUnknown(section);
      this.dependencies.onChange();
    }
  }

  /** The keys may still be in memory and the section cannot be read, so it says its state is unknown. */
  private showReadUnknown({ key }: ShownSection): void {
    if (this.section?.key !== key || !this.status) return;
    this.isReadUnknown = true;
    this.showStatus({ ...this.status, isUnlocked: false });
  }

  private async retryRead(): Promise<void> {
    if (!this.isReadUnknown || this.isBusy) return;
    await this.whileBusy(() => this.refresh());
  }

  private async lockAllFromUnknown(): Promise<void> {
    const { section } = this;
    if (!section || !this.isReadUnknown || this.isBusy) return;
    await this.lockNowBy(section, [() => this.dependencies.protectedNotes.lockAll()]);
  }

  /** Left and shown again meanwhile, the section is a new object, whose read closing may throw away. */
  private async readShownAgain({ key }: ShownSection): Promise<ReadOutcome> {
    const shown = this.section;
    return shown?.key === key ? this.readSection(shown) : 'outdated';
  }

  /**
   * Another window or the app locked sections; this one is read again in case it was among them. A
   * lock older than an unlock this window applied is not about the section as it is now, so it is ignored.
   */
  private async followLock(locationKeys: readonly string[], generation: number): Promise<void> {
    const freshKeys = locationKeys.filter((key) => !this.isOlderThanApplied(key, generation));
    for (const key of freshKeys) this.noteGeneration(key, generation);
    const { section } = this;
    if (!section) return;
    const isShownFresh = freshKeys.includes(section.key);
    if (locationKeys.includes(section.key) && !isShownFresh) await this.closeNotesShownLocked(section);
    if (freshKeys.length > 0) await this.followFreshLock(section, freshKeys);
  }

  /** Sections locked after what this window applied; the shown one is read again in case it was among them. */
  private async followFreshLock(section: ShownSection, freshKeys: readonly string[]): Promise<void> {
    if (freshKeys.includes(section.key)) await this.closeAsLocked(section);
    const isAnswerShown = (await this.readSection(section)) === 'shown';
    if (isAnswerShown && this.section === section && this.status?.isUnlocked === false)
      await this.closeNotesOf(section);
    this.dependencies.onChange();
  }

  /** A lock ignored as old may still be the one a read already showed, whose open notes it closes. */
  private async closeNotesShownLocked(section: ShownSection): Promise<void> {
    if (this.status?.isUnlocked === true) return;
    const hasOpenNotes = this.dependencies.session
      .currentState()
      .tabStrip.tabs()
      .some((tab) => isProtectedNoteIn(tab.location, section.key));
    if (hasOpenNotes) await this.closeNotesOf(section);
    this.dependencies.onChange();
  }

  /** A section known to have locked shows so at once, as reading it again may take long or fail. */
  private async closeAsLocked(section: ShownSection): Promise<void> {
    if (this.section?.key === section.key) this.isReadUnknown = false;
    if (this.section?.key === section.key && this.status)
      this.showStatus({ ...this.status, isUnlocked: false });
    await this.closeNotesOf(section);
    this.dependencies.onChange();
  }

  /** Notices for an operation starting now; after a lock or leave, one that would name something does not. */
  private noticesFromNow(): (key: MessageKey, values?: Readonly<Record<string, string>>) => void {
    const lockCountAtStart = this.lockCount;
    return (key, values) => {
      const isStale = values !== undefined && lockCountAtStart !== this.lockCount;
      if (isStale) this.dependencies.showNotice(namelessLeftoverOf(key) ?? 'protectedNotes.lock.unfinished');
      else this.dependencies.showNotice(key, values);
    };
  }

  /** What was shown while the section was unlocked goes; a section already seen as locked showed none. */
  private leaveContent(): void {
    this.lockCount += 1;
    if (this.status?.isUnlocked === true) this.dependencies.dismissSectionNotice();
  }

  /** Closes the section's tabs and drops whatever was rendered of them. */
  private async closeNotesOf(section: ShownSection): Promise<void> {
    // Another section may be shown by now; what it shows is not this lock's to forget.
    if (section.key === this.section?.key) this.forgetShownContent();
    const { session, hasUnsavedProtectedEdits, showNotice } = this.dependencies;
    if (hasUnsavedProtectedEdits()) showNotice('protectedNotes.lock.editsLost');
    const closingKeys = session
      .currentState()
      .tabStrip.tabs()
      .map((tab) => tab.location)
      .filter((location) => isProtectedNoteIn(location, section.key))
      .map((location) => location.canonicalKey);
    session.closeProtectedNotesOf(section.key);
    // A lock announced before its call returns has closed the tabs already; this waits for that close.
    this.forgettingRenders = this.forgettingRenders.then(() => forgetRendersOf(closingKeys));
    await this.forgettingRenders;
  }

  private forgetShownContent(): void {
    this.leaveContent();
    this.notes = [];
    this.search.forget();
    this.pictureUrls.forget();
    this.isAskingToLock = false;
    this.moves.forget();
    this.moveOut.forget();
  }

  private async whileBusy(work: () => Promise<void>): Promise<void> {
    this.isBusy = true;
    this.dependencies.onChange();
    try {
      await work();
    } finally {
      this.isBusy = false;
      this.dependencies.onChange();
    }
  }

  private shownSection(): ShownSection | undefined {
    const shown = this.dependencies.session.shownWorkspace();
    const location = shown ? notesLocationOf(shown) : undefined;
    return location ? { path: location.path, key: location.canonicalKey } : undefined;
  }
}

/** Runs each in turn until one finishes; throws the first failure when none does. */
async function tryEach(attempts: readonly (() => Promise<void>)[]): Promise<boolean> {
  let firstFailure: unknown;
  let hasFailed = false;
  for (const attempt of attempts) {
    try {
      await attempt();
      return true;
    } catch (error) {
      if (!hasFailed) firstFailure = error;
      hasFailed = true;
    }
  }
  throw firstFailure;
}

function stateOf(status: ProtectedStatus): ProtectedSectionState {
  if (!status.isSetUp) return 'notSetUp';
  return status.isUnlocked ? 'unlocked' : 'locked';
}

function isFolderWarningPending(error: unknown): boolean {
  return error instanceof ProtectedNotesError && error.failure === 'folderWarningPending';
}

function problemOf(error: unknown, problems: ProblemKeys, fallback: MessageKey): MessageKey {
  return (error instanceof ProtectedNotesError ? problems[error.failure] : undefined) ?? fallback;
}

async function forgetRendersOf(canonicalKeys: readonly string[]): Promise<void> {
  if (canonicalKeys.length === 0) return;
  try {
    // The editor's code loads on first use, not at start, and only an editor renders into this cache.
    const { SHARED_RENDER_CACHE } = await import('@mdx/editor');
    for (const canonicalKey of canonicalKeys) SHARED_RENDER_CACHE.forgetDocument(canonicalKey);
  } catch {
    // Nothing was rendered into the cache when the editor's code cannot load.
  }
}
