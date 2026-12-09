import { createTranslator, englishCatalog } from '@mdx/i18n';
import { describe, expect, it } from 'vitest';
import {
  PROTECTED_NOTES_HELP_TOPICS,
  protectedNotesHelpMessageKeys,
  protectedNotesHelpText,
} from './protectedNotesHelpTopics';

describe('protected notes help topics', () => {
  it('every message of the help is in the English catalog', () => {
    const keys = protectedNotesHelpMessageKeys();

    expect(keys.filter((key) => !Object.hasOwn(englishCatalog, key))).toEqual([]);
    expect(keys.every((key) => key.startsWith('settings.protectedNotes.help.'))).toBe(true);
  });

  it('says what protection covers, what Lock does and what it does not cover, in that order', () => {
    const translator = createTranslator();

    const headings = PROTECTED_NOTES_HELP_TOPICS.map((topic) => translator.translate(topic.headingKey));

    expect(headings).toEqual(['What it covers', 'What Lock does', 'What it does not cover']);
  });

  it('the searchable text holds the summary and every point', () => {
    const text = protectedNotesHelpText(createTranslator());

    expect(text).toContain('What protection covers');
    expect(text).toContain('Windows Credential Manager');
    expect(text).toContain('crash dumps');
    expect(text).toContain('Windows shuts down');
  });
});
