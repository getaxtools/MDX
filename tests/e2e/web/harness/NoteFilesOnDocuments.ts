import {
  InMemoryNoteFiles,
  type AppliedLinkUpdates,
  type DocumentLocation,
  type InMemoryDocumentFiles,
  type LinkUpdatesToApply,
  type NoteCreation,
  type NoteDeletion,
  type NoteInFolder,
  type NoteMove,
  type NoteRename,
  type NoteRestore,
  type NoteTrashEntry,
} from '@mdx/platform';

const NOTE_EXTENSION = /\.(md|markdown|mdown|mkd|mdx)$/i;

interface TrashedTexts {
  readonly note: string;
  readonly texts: ReadonlyMap<string, string>;
}

/** Notes that open as documents: what a note holds is what the document of the same path holds. */
export class NoteFilesOnDocuments extends InMemoryNoteFiles {
  private readonly trashedTexts = new Map<string, TrashedTexts>();

  constructor(
    private readonly documentFiles: InMemoryDocumentFiles,
    seededNotes: Readonly<Record<string, string>> = {},
    notesFolder = '',
  ) {
    super({ texts: seededNotes, folders: foldersAbove(Object.keys(seededNotes), notesFolder) });
    for (const [path, text] of Object.entries(seededNotes)) documentFiles.write(path, text);
  }

  override textOf(path: string): string | undefined {
    return super.textOf(path) === undefined ? undefined : this.documentFiles.textOf(path);
  }

  override async createNote(creation: NoteCreation): Promise<DocumentLocation> {
    const note = await super.createNote(creation);
    this.documentFiles.write(note.displayPath, '');
    return note;
  }

  override async createNoteInFolder(creation: NoteInFolder): Promise<DocumentLocation> {
    const note = await super.createNoteInFolder(creation);
    this.documentFiles.write(note.displayPath, creation.text);
    return note;
  }

  override async renameNote(rename: NoteRename): Promise<DocumentLocation> {
    const renamed = await super.renameNote(rename);
    this.relocateDocuments(rename.note, renamed.displayPath);
    return renamed;
  }

  override async moveNote(move: NoteMove): Promise<DocumentLocation> {
    const moved = await super.moveNote(move);
    this.relocateDocuments(move.note, moved.displayPath);
    return moved;
  }

  override async applyLinkUpdates(updates: LinkUpdatesToApply): Promise<AppliedLinkUpdates> {
    const applied = await super.applyLinkUpdates(updates);
    const notUpdated = new Set(applied.notUpdated.map(({ path }) => path));
    for (const { path } of updates.updates) {
      if (notUpdated.has(path)) continue;
      const absolute = `${updates.location}\\${path.replaceAll('/', '\\')}`;
      const text = super.textOf(absolute);
      if (text !== undefined) this.documentFiles.write(absolute, text);
    }
    return applied;
  }

  override async deleteNote(deletion: NoteDeletion): Promise<NoteTrashEntry> {
    const texts = this.documentTextsOfNoteAndChildren(deletion.note);
    const entry = await super.deleteNote(deletion);
    for (const path of texts.keys()) this.documentFiles.delete(path);
    this.trashedTexts.set(entry.id, { note: deletion.note, texts });
    return entry;
  }

  override async restoreNote(restore: NoteRestore): Promise<DocumentLocation> {
    const restored = await super.restoreNote(restore);
    const trashed = this.trashedTexts.get(restore.entryId);
    if (trashed) {
      this.trashedTexts.delete(restore.entryId);
      for (const [path, text] of trashed.texts)
        this.documentFiles.write(placedAfterMove(path, trashed.note, restored.displayPath), text);
    }
    return restored;
  }

  private documentTextsOfNoteAndChildren(note: string): Map<string, string> {
    const children = childrenFolderOf(note).toLowerCase();
    const texts = new Map<string, string>();
    for (const [path, text] of Object.entries(this.documentFiles.textsByPath())) {
      const key = path.toLowerCase();
      if (key === note.toLowerCase() || key.startsWith(`${children}\\`)) texts.set(path, text);
    }
    return texts;
  }

  private relocateDocuments(fromNote: string, toNote: string): void {
    for (const [path, text] of this.documentTextsOfNoteAndChildren(fromNote)) {
      this.documentFiles.delete(path);
      this.documentFiles.write(placedAfterMove(path, fromNote, toNote), text);
    }
  }
}

function childrenFolderOf(note: string): string {
  return note.replace(NOTE_EXTENSION, '');
}

function placedAfterMove(path: string, fromNote: string, toNote: string): string {
  if (path.toLowerCase() === fromNote.toLowerCase()) return toNote;
  return childrenFolderOf(toNote) + path.slice(childrenFolderOf(fromNote).length);
}

/** The folders between the notes folder and each note, outermost first. */
function foldersAbove(notePaths: readonly string[], notesFolder: string): string[] {
  const folders = new Set<string>();
  for (const path of notePaths) {
    const parts = path
      .slice(notesFolder.length + 1)
      .split('\\')
      .slice(0, -1);
    parts.forEach((_, index) => folders.add([notesFolder, ...parts.slice(0, index + 1)].join('\\')));
  }
  return [...folders];
}
