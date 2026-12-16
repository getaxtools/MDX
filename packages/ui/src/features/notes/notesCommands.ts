import type { NotesSettings } from '@mdx/core';
import type { DocumentLocation, ExportedNotes } from '@mdx/platform';

export type NoteTrashCommand =
  | { readonly kind: 'deleteNote'; readonly note: DocumentLocation }
  | { readonly kind: 'showNoteTrash' }
  | { readonly kind: 'restoreNote'; readonly entryId: string }
  | { readonly kind: 'emptyNoteTrash' };

export type NoteTemplateCommand =
  | { readonly kind: 'openTodaysNote' }
  | { readonly kind: 'showNewNoteFromTemplate' }
  | { readonly kind: 'createNoteFromTemplate'; readonly template: string; readonly name: string }
  | { readonly kind: 'updateNotesSettings'; readonly settings: NotesSettings };

export type NoteLinkUpdateCommand =
  | { readonly kind: 'applyNoteLinkUpdates'; readonly isAlwaysApplied: boolean }
  | { readonly kind: 'skipNoteLinkUpdates' }
  | { readonly kind: 'undoNoteLinkUpdates'; readonly updateNumber: number };

export type NoteTransferCommand =
  | { readonly kind: 'importNotesFolder' }
  | { readonly kind: 'cancelNotesImport' }
  | { readonly kind: 'showNotesImportReport' }
  /** Tells how a finished import went without its dialog, and keeps the report. */
  | { readonly kind: 'announceNotesImport' }
  /** `name` is what the dialog calls the exported notes, such as a note or folder name. */
  | { readonly kind: 'showNotesExport'; readonly notes: ExportedNotes; readonly name: string }
  | { readonly kind: 'chooseNotesExportFolder' }
  | { readonly kind: 'setNotesExportRelativeLinks'; readonly isOn: boolean }
  | { readonly kind: 'startNotesExport' }
  | { readonly kind: 'replaceExportedNotes' }
  | { readonly kind: 'closeNotesTransfer' }
  | { readonly kind: 'exportNoteAsHtml'; readonly note: DocumentLocation }
  | { readonly kind: 'printNote'; readonly note: DocumentLocation };

export type NotesCommand =
  | { readonly kind: 'createNote'; readonly parent: string; readonly name: string }
  | { readonly kind: 'renameNote'; readonly note: DocumentLocation; readonly name: string }
  | { readonly kind: 'moveNote'; readonly note: DocumentLocation; readonly into: string }
  | NoteTrashCommand
  | NoteTemplateCommand
  | NoteLinkUpdateCommand
  | NoteTransferCommand;

export const NOTE_TRASH_COMMAND_KINDS: readonly NoteTrashCommand['kind'][] = [
  'deleteNote',
  'showNoteTrash',
  'restoreNote',
  'emptyNoteTrash',
];

export const NOTE_TEMPLATE_COMMAND_KINDS: readonly NoteTemplateCommand['kind'][] = [
  'openTodaysNote',
  'showNewNoteFromTemplate',
  'createNoteFromTemplate',
  'updateNotesSettings',
];

export const NOTE_LINK_UPDATE_COMMAND_KINDS: readonly NoteLinkUpdateCommand['kind'][] = [
  'applyNoteLinkUpdates',
  'skipNoteLinkUpdates',
  'undoNoteLinkUpdates',
];

export const NOTE_TRANSFER_COMMAND_KINDS: readonly NoteTransferCommand['kind'][] = [
  'importNotesFolder',
  'cancelNotesImport',
  'showNotesImportReport',
  'announceNotesImport',
  'showNotesExport',
  'chooseNotesExportFolder',
  'setNotesExportRelativeLinks',
  'startNotesExport',
  'replaceExportedNotes',
  'closeNotesTransfer',
  'exportNoteAsHtml',
  'printNote',
];

const NOTES_COMMAND_KINDS: ReadonlySet<string> = new Set<NotesCommand['kind']>([
  'createNote',
  'renameNote',
  'moveNote',
  ...NOTE_TRASH_COMMAND_KINDS,
  ...NOTE_TEMPLATE_COMMAND_KINDS,
  ...NOTE_LINK_UPDATE_COMMAND_KINDS,
  ...NOTE_TRANSFER_COMMAND_KINDS,
]);

export function isNotesCommand(command: { readonly kind: string }): command is NotesCommand {
  return NOTES_COMMAND_KINDS.has(command.kind);
}
