import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import type { LanguageSupport } from '@codemirror/language';
import { BLANK_AFTER_MARKER_SYNTAX } from './blankAfterMarkerSyntax';
import { FRONT_MATTER_SYNTAX } from './frontMatterSyntax';
import { MATH_SYNTAX } from './mathSyntax';
import { QUOTE_END_SYNTAX } from './quoteEndSyntax';
import { QUOTE_TAB_SYNTAX } from './quoteTabSyntax';
import { READING_AHEAD } from './readingAhead';
import { TABLE_END_SYNTAX } from './tableEndSyntax';
import { TABLE_START_SYNTAX } from './tableStartSyntax';

let sharedSyntax: LanguageSupport | undefined;

/**
 * GitHub Flavored Markdown with the preview's math, front matter, quote ends and table bounds, the language every
 * editor and every editor command parses with.
 */
export function markdownSyntax(): LanguageSupport {
  sharedSyntax ??= markdown({
    base: markdownLanguage,
    extensions: [
      READING_AHEAD,
      FRONT_MATTER_SYNTAX,
      QUOTE_END_SYNTAX,
      QUOTE_TAB_SYNTAX,
      BLANK_AFTER_MARKER_SYNTAX,
      TABLE_START_SYNTAX,
      TABLE_END_SYNTAX,
      MATH_SYNTAX,
    ],
  });
  return sharedSyntax;
}
