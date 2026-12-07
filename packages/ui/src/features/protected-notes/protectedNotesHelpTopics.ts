import type { MessageKey, Translator } from '@mdx/i18n';

export interface ProtectedNotesHelpPoint {
  readonly termKey: MessageKey;
  readonly textKey: MessageKey;
}

export interface ProtectedNotesHelpTopic {
  readonly id: string;
  readonly headingKey: MessageKey;
  readonly points: readonly ProtectedNotesHelpPoint[];
}

export const PROTECTED_NOTES_HELP_SUMMARY_KEY: MessageKey = 'settings.protectedNotes.help.summary';
export const PROTECTED_NOTES_HELP_INTRO_KEY: MessageKey = 'settings.protectedNotes.help.intro';

export const PROTECTED_NOTES_HELP_TOPICS: readonly ProtectedNotesHelpTopic[] = [
  {
    id: 'covered',
    headingKey: 'settings.protectedNotes.help.covered.heading',
    points: [
      {
        termKey: 'settings.protectedNotes.help.covered.encrypted.term',
        textKey: 'settings.protectedNotes.help.covered.encrypted.text',
      },
      {
        termKey: 'settings.protectedNotes.help.covered.leftOut.term',
        textKey: 'settings.protectedNotes.help.covered.leftOut.text',
      },
      {
        termKey: 'settings.protectedNotes.help.covered.memoryOnly.term',
        textKey: 'settings.protectedNotes.help.covered.memoryOnly.text',
      },
      {
        termKey: 'settings.protectedNotes.help.covered.copying.term',
        textKey: 'settings.protectedNotes.help.covered.copying.text',
      },
    ],
  },
  {
    id: 'lock',
    headingKey: 'settings.protectedNotes.help.lock.heading',
    points: [
      {
        termKey: 'settings.protectedNotes.help.lock.now.term',
        textKey: 'settings.protectedNotes.help.lock.now.text',
      },
      {
        termKey: 'settings.protectedNotes.help.lock.byItself.term',
        textKey: 'settings.protectedNotes.help.lock.byItself.text',
      },
    ],
  },
  {
    id: 'limits',
    headingKey: 'settings.protectedNotes.help.limits.heading',
    points: [
      {
        termKey: 'settings.protectedNotes.help.limits.unlockedPc.term',
        textKey: 'settings.protectedNotes.help.limits.unlockedPc.text',
      },
      {
        termKey: 'settings.protectedNotes.help.limits.rememberOnThisPc.term',
        textKey: 'settings.protectedNotes.help.limits.rememberOnThisPc.text',
      },
      {
        termKey: 'settings.protectedNotes.help.limits.lostKeys.term',
        textKey: 'settings.protectedNotes.help.limits.lostKeys.text',
      },
      {
        termKey: 'settings.protectedNotes.help.limits.olderCopies.term',
        textKey: 'settings.protectedNotes.help.limits.olderCopies.text',
      },
      {
        termKey: 'settings.protectedNotes.help.limits.movedIn.term',
        textKey: 'settings.protectedNotes.help.limits.movedIn.text',
      },
      {
        termKey: 'settings.protectedNotes.help.limits.screenCapture.term',
        textKey: 'settings.protectedNotes.help.limits.screenCapture.text',
      },
      {
        termKey: 'settings.protectedNotes.help.limits.copiesOutside.term',
        textKey: 'settings.protectedNotes.help.limits.copiesOutside.text',
      },
      {
        termKey: 'settings.protectedNotes.help.limits.windowsFiles.term',
        textKey: 'settings.protectedNotes.help.limits.windowsFiles.text',
      },
      {
        termKey: 'settings.protectedNotes.help.limits.unsavedEdits.term',
        textKey: 'settings.protectedNotes.help.limits.unsavedEdits.text',
      },
    ],
  },
];

export function protectedNotesHelpMessageKeys(): MessageKey[] {
  return [
    PROTECTED_NOTES_HELP_SUMMARY_KEY,
    PROTECTED_NOTES_HELP_INTRO_KEY,
    ...PROTECTED_NOTES_HELP_TOPICS.flatMap((topic) => [
      topic.headingKey,
      ...topic.points.flatMap((point) => [point.termKey, point.textKey]),
    ]),
  ];
}

/** Every word of the help, for the settings search. */
export function protectedNotesHelpText(translator: Translator): string {
  return protectedNotesHelpMessageKeys()
    .map((key) => translator.translate(key))
    .join(' ');
}
