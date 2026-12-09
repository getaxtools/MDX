import type { DocumentLocation } from '@mdx/platform';

export type ProtectedNotesCommand =
  | { readonly kind: 'showProtectedSetUp' }
  | { readonly kind: 'setUpProtectedSection'; readonly password: string }
  | { readonly kind: 'finishProtectedSetUp' }
  | { readonly kind: 'unlockProtectedSection'; readonly password: string; readonly shouldRemember: boolean }
  | { readonly kind: 'unlockProtectedOnThisPc' }
  | {
      readonly kind: 'unlockProtectedWithRecoveryKey';
      readonly recoveryKey: string;
      readonly newPassword: string;
    }
  | { readonly kind: 'acceptProtectedFolder' }
  | { readonly kind: 'forgetProtectedOnThisPc' }
  | { readonly kind: 'openProtectedNote'; readonly noteId: string }
  | { readonly kind: 'createProtectedNote'; readonly title: string }
  | { readonly kind: 'searchProtectedNotes'; readonly query: string }
  | { readonly kind: 'lockProtectedNotes' }
  | { readonly kind: 'retryProtectedRead' }
  | { readonly kind: 'lockAllProtectedNotes' }
  | { readonly kind: 'confirmProtectedLock' }
  | { readonly kind: 'cancelProtectedLock' }
  | { readonly kind: 'showProtectedMoveIn'; readonly note: DocumentLocation }
  | { readonly kind: 'confirmProtectedMoveIn' }
  | { readonly kind: 'cancelProtectedMoveIn' }
  | { readonly kind: 'showProtectedMoveOut'; readonly noteId: string }
  | { readonly kind: 'confirmProtectedMoveOut' }
  | { readonly kind: 'cancelProtectedMoveOut' }
  | { readonly kind: 'backUpProtectedNotes' }
  | { readonly kind: 'restoreProtectedBackup' };

const PROTECTED_NOTES_COMMAND_KINDS: ReadonlySet<string> = new Set<ProtectedNotesCommand['kind']>([
  'showProtectedSetUp',
  'setUpProtectedSection',
  'finishProtectedSetUp',
  'unlockProtectedSection',
  'unlockProtectedOnThisPc',
  'unlockProtectedWithRecoveryKey',
  'acceptProtectedFolder',
  'forgetProtectedOnThisPc',
  'openProtectedNote',
  'createProtectedNote',
  'searchProtectedNotes',
  'lockProtectedNotes',
  'retryProtectedRead',
  'lockAllProtectedNotes',
  'confirmProtectedLock',
  'cancelProtectedLock',
  'showProtectedMoveIn',
  'confirmProtectedMoveIn',
  'cancelProtectedMoveIn',
  'showProtectedMoveOut',
  'confirmProtectedMoveOut',
  'cancelProtectedMoveOut',
  'backUpProtectedNotes',
  'restoreProtectedBackup',
]);

export function isProtectedNotesCommand(command: {
  readonly kind: string;
}): command is ProtectedNotesCommand {
  return PROTECTED_NOTES_COMMAND_KINDS.has(command.kind);
}
