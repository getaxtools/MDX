export type NotesMoveCommand =
  | { readonly kind: 'changeNotesLocation' }
  | { readonly kind: 'startNotesMove' }
  | { readonly kind: 'resumeNotesMove' }
  | { readonly kind: 'stopNotesMove' }
  | { readonly kind: 'cancelNotesMove' }
  | { readonly kind: 'postponeNotesMove' }
  | { readonly kind: 'keepOldNotesCopy' }
  | { readonly kind: 'askToRemoveOldNotesCopy' }
  | { readonly kind: 'removeOldNotesCopy' }
  | { readonly kind: 'stopNotesMoveAndClose' }
  | { readonly kind: 'keepMovingNotes' };

const NOTES_MOVE_COMMAND_KINDS: ReadonlySet<string> = new Set<NotesMoveCommand['kind']>([
  'changeNotesLocation',
  'startNotesMove',
  'resumeNotesMove',
  'stopNotesMove',
  'cancelNotesMove',
  'postponeNotesMove',
  'keepOldNotesCopy',
  'askToRemoveOldNotesCopy',
  'removeOldNotesCopy',
  'stopNotesMoveAndClose',
  'keepMovingNotes',
]);

export function isNotesMoveCommand(command: { readonly kind: string }): command is NotesMoveCommand {
  return NOTES_MOVE_COMMAND_KINDS.has(command.kind);
}
