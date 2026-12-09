import {
  ProtectedNotesError,
  type AddedProtectedAttachment,
  type MoveInResult,
  type MoveOutResult,
  type NewProtectedNote,
  type PasswordChange,
  type PasswordChangeResult,
  type ReencryptionProgress,
  type ProtectedFolderWarning,
  type ProtectedNoteEdit,
  type ProtectedNoteSummary,
  type ProtectedNoteText,
  type ProtectedNotesLockedListener,
  type ProtectedMoveIn,
  type ProtectedMoveOut,
  type ProtectedNotesLockRequestListener,
  type ProtectedNotesPort,
  type ProtectedStatus,
  type UnlockResult,
} from '../ProtectedNotesPort';

const MIN_PASSWORD_LENGTH = 10;
const FIRST_TIME_MS = 1_000;
const HEX_RADIX = 16;
const NOTE_ID_LENGTH = 32;
const RECOVERY_NUMBER_LENGTH = 4;
const NOTE_ID = /^[0-9a-f]{32}$/;
const MARKDOWN_EXTENSION = '.md';
const MAX_NAME_ATTEMPTS = 20;
const ATTACHMENT_FOLDER = 'Attachments';
/** The picture kinds the fake tells from their first bytes, by the extension the section gives them. */
const PICTURE_SIGNATURES: readonly (readonly [string, string])[] = [
  ['png', '\x89PNG'],
  ['jpg', '\xFF\xD8\xFF'],
  ['gif', 'GIF8'],
];

interface StoredNote {
  readonly summary: ProtectedNoteSummary;
  readonly text: string;
  readonly revision: number;
  readonly pictureBytes?: Uint8Array;
}

interface Section {
  password: string;
  recoveryKey: string;
  isUnlocked: boolean;
  isRemembered: boolean;
  /** Notes still to seal again with a new key. */
  reencryptionRemaining: number;
  readonly notes: Map<string, StoredNote>;
  /** Found by the next unlock, as when an older copy of the folder was put back. */
  warningOnNextUnlock: ProtectedFolderWarning | undefined;
  /** Found by an unlock and not answered yet; its notes stay closed until the folder is kept or it locks. */
  folderWarning: ProtectedFolderWarning | undefined;
}

/** Notes the fake seals again per call, as the native layer does a few at a time. */
const REENCRYPTION_BATCH = 16;

/** Protected sections in memory, behaving as the native ones do, for UI tests and component tests. */
export class InMemoryProtectedNotes implements ProtectedNotesPort {
  /** By their notes locations' canonical keys. */
  private readonly sections = new Map<string, Section>();
  private readonly lockListeners = new Set<ProtectedNotesLockedListener>();
  private readonly lockRequestListeners = new Set<ProtectedNotesLockRequestListener>();
  /** The plain notes of every notes location, by path, which notes move in from and out to. */
  readonly plainNotes = new Map<string, string>();
  /** Picture files the user dropped on the window, by path, as the native layer remembers them. */
  readonly droppedPictures = new Map<string, Uint8Array>();
  /** The folder the backup and restore dialogs return; `undefined` acts as if the user cancelled. */
  chosenFolder: string | undefined = 'D:\\Backups';
  /** Backups by their folder, as they were when made. */
  private readonly backups = new Map<string, Section>();
  /** What is on the clipboard, by `copyText` or `copyAsAnotherProgram`. */
  clipboardText: string | undefined;
  /** The section the clipboard text came from, while it is still on the clipboard. */
  private clipboardSection: string | undefined;
  private nextNote = 0;
  private recoveryKeyCount = 0;
  private clock = FIRST_TIME_MS;
  private generation = 0;

  status(location: string): Promise<ProtectedStatus> {
    const section = this.sections.get(canonicalKeyOf(location));
    return Promise.resolve({
      isSetUp: section !== undefined,
      isUnlocked: section?.isUnlocked === true,
      ...(section?.folderWarning === undefined ? {} : { folderWarning: section.folderWarning }),
      canUnlockOnThisPc: section?.isRemembered === true,
      isReencrypting: (section?.reencryptionRemaining ?? 0) > 0,
      generation: this.generation,
    });
  }

  setUp(location: string, password: string): Promise<{ readonly recoveryKey: string }> {
    if (codePointCount(password) < MIN_PASSWORD_LENGTH) return refused('passwordTooShort');
    const key = canonicalKeyOf(location);
    if (this.sections.has(key)) return refused('alreadySetUp');
    const recoveryKey = this.newRecoveryKeyText();
    this.sections.set(key, {
      password,
      recoveryKey,
      isUnlocked: true,
      isRemembered: false,
      reencryptionRemaining: 0,
      notes: new Map(),
      warningOnNextUnlock: undefined,
      folderWarning: undefined,
    });
    this.generation += 1;
    return Promise.resolve({ recoveryKey });
  }

  async unlock(location: string, password: string, shouldRemember: boolean): Promise<UnlockResult> {
    const section = await this.sectionOf(location);
    if (section.password !== password) return refused('wrongPassword');
    if (shouldRemember) section.isRemembered = true;
    return this.unlocked(section);
  }

  async unlockWithRecoveryKey(
    location: string,
    { recoveryKey, newPassword }: { readonly recoveryKey: string; readonly newPassword: string },
  ): Promise<UnlockResult> {
    if (codePointCount(newPassword) < MIN_PASSWORD_LENGTH) return refused('passwordTooShort');
    const section = await this.sectionOf(location);
    if (section.recoveryKey.toUpperCase() !== recoveryKey.trim().toUpperCase())
      return refused('wrongPassword');
    section.password = newPassword;
    return this.unlocked(section);
  }

  /** This PC stays remembered; the fake has no other PCs. */
  async changePassword(
    location: string,
    { currentPassword, newPassword, shouldReencrypt }: PasswordChange,
  ): Promise<PasswordChangeResult> {
    if (codePointCount(newPassword) < MIN_PASSWORD_LENGTH) return refused('passwordTooShort');
    const section = await this.acceptedSectionOf(location);
    if (section.password !== currentPassword) return refused('wrongPassword');
    if (section.reencryptionRemaining > 0) return refused('reencryptionPending');
    section.password = newPassword;
    if (!shouldReencrypt) return {};
    section.recoveryKey = this.newRecoveryKeyText();
    section.reencryptionRemaining = section.notes.size;
    return { recoveryKey: section.recoveryKey };
  }

  async continueReencryption(location: string): Promise<ReencryptionProgress> {
    const section = await this.acceptedSectionOf(location);
    section.reencryptionRemaining = Math.max(section.reencryptionRemaining - REENCRYPTION_BATCH, 0);
    return { remaining: section.reencryptionRemaining, damaged: 0, heldBack: 0, isUnverifiable: false };
  }

  /** The fake holds no files back, so finishing ends any re-encryption once the password matches. */
  async finishReencryption(location: string, password: string): Promise<void> {
    const section = await this.acceptedSectionOf(location);
    if (section.password !== password) return refused('wrongPassword');
    section.reencryptionRemaining = 0;
  }

  async newRecoveryKey(location: string, password: string): Promise<{ readonly recoveryKey: string }> {
    const section = await this.acceptedSectionOf(location);
    if (section.password !== password) return refused('wrongPassword');
    section.recoveryKey = this.newRecoveryKeyText();
    return { recoveryKey: section.recoveryKey };
  }

  async unlockOnThisPc(location: string): Promise<UnlockResult> {
    const section = await this.sectionOf(location);
    if (!section.isRemembered) return refused('notRemembered');
    return this.unlocked(section);
  }

  async acceptFolder(location: string): Promise<void> {
    const section = await this.unlockedSectionOf(location);
    if (section.folderWarning === undefined) return refused('invalidRequest');
    section.folderWarning = undefined;
  }

  /** The next unlock of the section finds its folder older than this PC last saw, as a put-back copy would be. */
  findOlderFolderOnNextUnlock(location: string, warning: ProtectedFolderWarning = 'olderNotes'): void {
    const section = this.sections.get(canonicalKeyOf(location));
    if (section) section.warningOnNextUnlock = warning;
  }

  async forgetThisPc(location: string): Promise<void> {
    const section = await this.unlockedSectionOf(location);
    section.isRemembered = false;
  }

  lock(location: string): Promise<void> {
    const key = canonicalKeyOf(location);
    const section = this.sections.get(key);
    if (section?.isUnlocked === true) {
      section.isUnlocked = false;
      section.folderWarning = undefined;
      this.generation += 1;
      this.announceLocked([key]);
    }
    return Promise.resolve();
  }

  async copyText(location: string, text: string): Promise<void> {
    await this.unlockedSectionOf(location);
    this.clipboardText = text;
    this.clipboardSection = canonicalKeyOf(location);
  }

  copyAsAnotherProgram(text: string): void {
    this.clipboardText = text;
    this.clipboardSection = undefined;
  }

  /** Every window that listens saves first, as the native side asks each open window. */
  async saveBeforeLock(location: string): Promise<boolean> {
    return this.askToSave([canonicalKeyOf(location)]);
  }

  async lockAll(): Promise<void> {
    await this.askToSave([...this.sections].filter(([, section]) => section.isUnlocked).map(([key]) => key));
    const unlocked = [...this.sections].filter(([, section]) => section.isUnlocked);
    for (const [, section] of unlocked) {
      section.isUnlocked = false;
      section.folderWarning = undefined;
    }
    this.generation += 1;
    this.announceLocked(unlocked.map(([key]) => key));
  }

  onLockRequested(listener: ProtectedNotesLockRequestListener): () => void {
    this.lockRequestListeners.add(listener);
    return () => this.lockRequestListeners.delete(listener);
  }

  private async askToSave(locationKeys: readonly string[]): Promise<boolean> {
    if (locationKeys.length === 0) return true;
    const answers = await Promise.all(
      [...this.lockRequestListeners].map((listener) => listener(locationKeys).catch(() => false)),
    );
    return answers.every(Boolean);
  }

  onLocked(listener: ProtectedNotesLockedListener): () => void {
    this.lockListeners.add(listener);
    return () => this.lockListeners.delete(listener);
  }

  /** Delivers a lock announcement as it arrives when it was held back: it names the generation it had. */
  announceLockAt(locationKeys: readonly string[], generation: number): void {
    for (const listener of this.lockListeners) listener(locationKeys, generation);
  }

  private unlocked(section: Section): UnlockResult {
    section.isUnlocked = true;
    section.folderWarning ??= section.warningOnNextUnlock;
    section.warningOnNextUnlock = undefined;
    this.generation += 1;
    const { folderWarning } = section;
    return { ...(folderWarning === undefined ? {} : { folderWarning }), generation: this.generation };
  }

  private announceLocked(locationKeys: readonly string[]): void {
    if (locationKeys.length === 0) return;
    if (this.clipboardSection !== undefined && locationKeys.includes(this.clipboardSection)) {
      this.clipboardText = undefined;
      this.clipboardSection = undefined;
    }
    for (const listener of this.lockListeners) listener(locationKeys, this.generation);
  }

  async list(location: string): Promise<ProtectedNoteSummary[]> {
    const section = await this.acceptedSectionOf(location);
    return [...section.notes.values()].map((note) => note.summary);
  }

  async create(location: string, { title, folder }: NewProtectedNote): Promise<string> {
    const section = await this.acceptedSectionOf(location);
    if (title.trim() === '') return refused('invalidRequest');
    return this.addNote(section, { title, folder }, '');
  }

  async moveIn(
    location: string,
    { notePath, intoFolder, isConfirmed }: ProtectedMoveIn,
  ): Promise<MoveInResult> {
    if (!isConfirmed) return refused('invalidRequest');
    if (!notePath.startsWith(`${location}\\`)) return refused('accessDenied');
    const text = this.plainNotes.get(notePath);
    if (text === undefined) return refused('notFound');
    const section = await this.acceptedSectionOf(location);
    const title = fileNameOf(notePath).slice(0, -MARKDOWN_EXTENSION.length);
    const noteId = this.addNote(section, { title, folder: intoFolder }, text);
    this.plainNotes.delete(notePath);
    return { noteId, isPlainCopyKept: false };
  }

  async moveOut(
    location: string,
    { noteId, intoFolder, isConfirmed }: ProtectedMoveOut,
  ): Promise<MoveOutResult> {
    if (!isConfirmed || !NOTE_ID.test(noteId)) return refused('invalidRequest');
    if (intoFolder !== location && !intoFolder.startsWith(`${location}\\`)) return refused('accessDenied');
    const section = await this.acceptedSectionOf(location);
    const note = section.notes.get(noteId);
    if (!note) return refused('notFound');
    const path = this.freePlainNotePath(intoFolder, note.summary.title);
    if (path === undefined) return refused('invalidRequest');
    this.plainNotes.set(path, note.text);
    section.notes.delete(noteId);
    const plain = { canonicalKey: canonicalKeyOf(path), displayPath: path, fileName: fileNameOf(path) };
    return { note: plain, isProtectedCopyKept: false };
  }

  async addPastedAttachment(
    location: string,
    picture: { readonly name: string; readonly bytes: Uint8Array },
  ): Promise<AddedProtectedAttachment> {
    const section = await this.acceptedSectionOf(location);
    return this.addPicture(section, picture.name, picture.bytes);
  }

  async addDroppedAttachment(location: string, path: string): Promise<AddedProtectedAttachment> {
    const bytes = this.droppedPictures.get(path);
    if (bytes === undefined) return refused('accessDenied');
    const section = await this.acceptedSectionOf(location);
    this.droppedPictures.delete(path);
    return this.addPicture(section, fileNameOf(path), bytes);
  }

  async openAttachment(location: string, noteId: string): Promise<Uint8Array> {
    if (!NOTE_ID.test(noteId)) return refused('invalidRequest');
    const section = await this.acceptedSectionOf(location);
    const bytes = section.notes.get(noteId)?.pictureBytes;
    return bytes ? Uint8Array.from(bytes) : refused('notFound');
  }

  async backUp(location: string): Promise<string | undefined> {
    const section = await this.sectionOf(location);
    if (this.chosenFolder === undefined) return undefined;
    const folder = this.freeBackupFolder(this.chosenFolder);
    this.backups.set(folder, copyOf(section));
    return folder;
  }

  async restore(location: string): Promise<boolean> {
    const key = canonicalKeyOf(location);
    if (this.sections.has(key)) return refused('alreadySetUp');
    if (this.chosenFolder === undefined) return false;
    const backup = this.backups.get(this.chosenFolder);
    if (!backup) return refused('notSetUp');
    this.sections.set(key, {
      ...copyOf(backup),
      isUnlocked: false,
      isRemembered: false,
      folderWarning: undefined,
    });
    return Promise.resolve(true);
  }

  private freeBackupFolder(into: string): string {
    const name = `${into}\\MDX protected notes backup`;
    let folder = name;
    for (let number = 2; this.backups.has(folder); number += 1) folder = `${name} ${String(number)}`;
    return folder;
  }

  private addPicture(section: Section, name: string, bytes: Uint8Array): Promise<AddedProtectedAttachment> {
    const extension = PICTURE_SIGNATURES.find(
      ([, signature]) => String.fromCharCode(...bytes.subarray(0, signature.length)) === signature,
    )?.[0];
    if (extension === undefined) return refused('invalidRequest');
    const stem = name.replace(/\.[^.]*$/, '') || 'image';
    const isTaken = (fileName: string) =>
      [...section.notes.values()].some(
        (note) =>
          note.summary.kind === 'attachment' && note.summary.title.toLowerCase() === fileName.toLowerCase(),
      );
    let fileName = `${stem}.${extension}`;
    for (let number = 2; isTaken(fileName); number += 1) fileName = `${stem}-${String(number)}.${extension}`;
    const noteId = this.addNote(section, { title: fileName, folder: ATTACHMENT_FOLDER }, '');
    const note = section.notes.get(noteId);
    if (note)
      section.notes.set(noteId, {
        ...note,
        summary: { ...note.summary, kind: 'attachment' },
        pictureBytes: Uint8Array.from(bytes),
      });
    return Promise.resolve({ noteId, fileName });
  }

  private freePlainNotePath(folder: string, title: string): string | undefined {
    const names = [title];
    for (let number = 2; number <= MAX_NAME_ATTEMPTS; number += 1) names.push(`${title} ${String(number)}`);
    return names
      .map((name) => `${folder}\\${name}${MARKDOWN_EXTENSION}`)
      .find((path) => !this.plainNotes.has(path));
  }

  private addNote(section: Section, { title, folder }: NewProtectedNote, text: string): string {
    this.nextNote += 1;
    const noteId = this.nextNote.toString(HEX_RADIX).padStart(NOTE_ID_LENGTH, '0');
    const summary: ProtectedNoteSummary = {
      noteId,
      title,
      folder,
      kind: 'note',
      modifiedMs: this.tick(),
      state: 'current',
    };
    section.notes.set(noteId, { summary, text, revision: 1 });
    return noteId;
  }

  async open(location: string, noteId: string): Promise<ProtectedNoteText> {
    if (!NOTE_ID.test(noteId)) return refused('invalidRequest');
    const section = await this.acceptedSectionOf(location);
    const note = section.notes.get(noteId);
    if (!note) return refused('notFound');
    return {
      text: note.text,
      encoding: 'utf-8',
      hasByteOrderMark: false,
      hasDecodingErrors: false,
      lineEnding: note.text.includes('\r\n') ? 'crlf' : 'lf',
      revision: note.revision,
      isOlderCopy: false,
    };
  }

  async save(location: string, edit: ProtectedNoteEdit): Promise<number> {
    if (!NOTE_ID.test(edit.noteId)) return refused('invalidRequest');
    const section = await this.acceptedSectionOf(location);
    const note = section.notes.get(edit.noteId);
    if (!note) return refused('notFound');
    const revision = note.revision + 1;
    section.notes.set(edit.noteId, {
      summary: { ...note.summary, modifiedMs: this.tick() },
      text: edit.text,
      revision,
    });
    return revision;
  }

  private sectionOf(location: string): Promise<Section> {
    const section = this.sections.get(canonicalKeyOf(location));
    return section ? Promise.resolve(section) : refused('notSetUp');
  }

  private async unlockedSectionOf(location: string): Promise<Section> {
    const section = await this.sectionOf(location);
    return section.isUnlocked ? section : refused('locked');
  }

  private async acceptedSectionOf(location: string): Promise<Section> {
    const section = await this.unlockedSectionOf(location);
    return section.folderWarning === undefined ? section : refused('folderWarningPending');
  }

  private newRecoveryKeyText(): string {
    this.recoveryKeyCount += 1;
    const number = String(this.recoveryKeyCount).padStart(RECOVERY_NUMBER_LENGTH, '0');
    return `RCVR-${number}-0000-0000-0000-0000-0000-0000-0000-0000-0000-0000-0000-00`;
  }

  private tick(): number {
    this.clock += 1;
    return this.clock;
  }
}

/** Keys are case-folded because Windows paths are case-insensitive. */
function canonicalKeyOf(location: string): string {
  return location.toLowerCase();
}

function copyOf(section: Section): Section {
  return { ...section, notes: new Map(section.notes) };
}

function fileNameOf(path: string): string {
  return path.slice(path.lastIndexOf('\\') + 1);
}

/** Characters as the native layer counts them: Unicode code points. */
function codePointCount(text: string): number {
  return Array.from(text).length;
}

function refused(failure: ConstructorParameters<typeof ProtectedNotesError>[0]): Promise<never> {
  return Promise.reject(new ProtectedNotesError(failure));
}
