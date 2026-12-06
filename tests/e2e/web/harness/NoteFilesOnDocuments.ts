import {
  InMemoryNoteFiles,
  type DocumentLocation,
  type InMemoryDocumentFiles,
  type NoteCreation,
  type NoteInFolder,
} from '@mdx/platform';

/** Notes that open as documents: what a note holds is what the document of the same path holds. */
export class NoteFilesOnDocuments extends InMemoryNoteFiles {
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
