export type NotesLocationCommand =
  | { readonly kind: 'retryNotesLocation' }
  | { readonly kind: 'locateNotesLocation' }
  | { readonly kind: 'chooseNotesLocation' };

const NOTES_LOCATION_COMMAND_KINDS: ReadonlySet<string> = new Set<NotesLocationCommand['kind']>([
  'retryNotesLocation',
  'locateNotesLocation',
  'chooseNotesLocation',
]);

export function isNotesLocationCommand(command: { readonly kind: string }): command is NotesLocationCommand {
  return NOTES_LOCATION_COMMAND_KINDS.has(command.kind);
}
