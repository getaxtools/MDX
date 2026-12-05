import {
  InMemoryNoteFiles,
  type DocumentLocation,
  type InMemoryDocumentFiles,
  type NoteCreation,
  type NoteInFolder,
} from '@mdx/platform';

/** A created note can be opened as a document; other changes to notes do not reach the document fake. */
export class NoteFilesOnDocuments extends InMemoryNoteFiles {
  constructor(private readonly documentFiles: InMemoryDocumentFiles) {
    super();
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
