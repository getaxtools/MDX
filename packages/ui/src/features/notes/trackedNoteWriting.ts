import type { NoteFilesPort, NoteTransferPort } from '@mdx/platform';

import type { WritingInFlight } from './WritingInFlight';

/**
 * The note ports with their writing followed, so turning the Notes kind off can let a write finish
 * rather than cut it short.
 *
 * Only the calls that write are followed. Reading and the two folder pickers are left alone: a
 * picker waits for the reader, and a stop that waited for it would hold until the reader answered.
 */
export function trackNoteFileWriting(noteFiles: NoteFilesPort, writing: WritingInFlight): NoteFilesPort {
  return {
    listFolder: (folderPath) => noteFiles.listFolder(folderPath),
    findNotes: (location) => noteFiles.findNotes(location),
    readNote: (path) => noteFiles.readNote(path),
    listTrash: (location) => noteFiles.listTrash(location),
    createNote: (creation) => writing.track(noteFiles.createNote(creation)),
    createNoteInFolder: (note) => writing.track(noteFiles.createNoteInFolder(note)),
    renameNote: (rename) => writing.track(noteFiles.renameNote(rename)),
    moveNote: (move) => writing.track(noteFiles.moveNote(move)),
    deleteNote: (deletion) => writing.track(noteFiles.deleteNote(deletion)),
    restoreNote: (restore) => writing.track(noteFiles.restoreNote(restore)),
    emptyTrash: (location) => writing.track(noteFiles.emptyTrash(location)),
    applyLinkUpdates: (updates) => writing.track(noteFiles.applyLinkUpdates(updates)),
  };
}

export function trackNoteTransferWriting(
  noteTransfer: NoteTransferPort,
  writing: WritingInFlight,
): NoteTransferPort {
  return {
    pickImportFolder: () => noteTransfer.pickImportFolder(),
    pickExportFolder: (location) => noteTransfer.pickExportFolder(location),
    importFolder: (request, onProgress) => writing.track(noteTransfer.importFolder(request, onProgress)),
    exportNotes: (request) => writing.track(noteTransfer.exportNotes(request)),
    cancelImport: () => writing.track(noteTransfer.cancelImport()),
  };
}
