import type { MessageKey } from '@mdx/i18n';

export interface NoticeText {
  readonly key: MessageKey;
  readonly values?: Readonly<Record<string, string | number>>;
}

/** Said instead of a warning naming a note once a lock or leave forbids it, so nothing left is missed. */
const NAMELESS_LEFTOVER_NOTICES: Partial<Record<MessageKey, MessageKey>> = {
  'protectedNotes.moveIn.plainCopyKept': 'protectedNotes.lock.plainCopyLeft',
  'protectedNotes.moveOut.changedCopyKept': 'protectedNotes.lock.plainCopyLeft',
  'protectedNotes.moveIn.changedCopyKept': 'protectedNotes.lock.protectedCopyLeft',
  'protectedNotes.moveOut.protectedCopyKept': 'protectedNotes.lock.protectedCopyLeft',
  'protectedNotes.moveIn.indexKept': 'protectedNotes.lock.searchWordsLeft',
  'protectedNotes.moveIn.listsKept': 'protectedNotes.lock.listedNameLeft',
  'protectedNotes.moveIn.listsAndIndexKept': 'protectedNotes.lock.listedNameAndWordsLeft',
};

const LEFTOVER_WARNINGS: ReadonlySet<MessageKey> = new Set(
  Object.entries(NAMELESS_LEFTOVER_NOTICES).flat() as MessageKey[],
);

/** A combined warning says all the narrower one of the same move did. */
const NARROWER_WARNINGS: Partial<Record<MessageKey, MessageKey>> = {
  'protectedNotes.moveIn.listsAndIndexKept': 'protectedNotes.moveIn.indexKept',
  'protectedNotes.lock.listedNameAndWordsLeft': 'protectedNotes.lock.searchWordsLeft',
};

export function namelessLeftoverOf(key: MessageKey): MessageKey | undefined {
  return NAMELESS_LEFTOVER_NOTICES[key];
}

/**
 * Warnings that a move left something behind. The window shows one notice at a time, so each is owed
 * until the user dismisses it, however many other notices take its place.
 */
export class OwedLeftoverWarnings {
  private warnings: readonly NoticeText[] = [];

  noteShown(notice: NoticeText): void {
    if (!LEFTOVER_WARNINGS.has(notice.key)) return;
    const others = this.warnings.filter((owed) => !isSame(owed, notice) && !isNarrower(owed, notice));
    this.warnings = [...others, notice];
  }

  noteDismissed(notice: NoticeText): void {
    this.warnings = this.warnings.filter((owed) => !isSame(owed, notice));
  }

  latest(): NoticeText | undefined {
    return this.warnings.at(-1);
  }

  forgetNames(): void {
    const named = this.warnings;
    this.warnings = [];
    for (const { key } of named) this.noteShown({ key: namelessLeftoverOf(key) ?? key });
  }
}

function isSame(first: NoticeText, second: NoticeText): boolean {
  return first.key === second.key && JSON.stringify(first.values) === JSON.stringify(second.values);
}

function isNarrower(owed: NoticeText, notice: NoticeText): boolean {
  return NARROWER_WARNINGS[notice.key] === owed.key && owed.values?.fileName === notice.values?.fileName;
}
