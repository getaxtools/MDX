import type { BlockContext, Line, MarkdownConfig } from './markdownParserTypes';
import { continuedQuoteCount, continuesQuoteLazily, enclosingQuoteCount } from './quoteRegion';

/**
 * Ends a quote where the preview ends it: a line without the quote's marker leaves the quote at any
 * block the preview would start there, including a list that could not interrupt a paragraph.
 */
export const QUOTE_END_SYNTAX: MarkdownConfig = {
  parseBlock: [{ name: 'QuoteEnd', endLeaf: leavesQuote }],
};

function leavesQuote(context: BlockContext, line: Line): boolean {
  if (continuedQuoteCount(line) >= enclosingQuoteCount(context)) return false;
  return !continuesQuoteLazily({ content: line.text.slice(line.pos), isAfterEmptyQuoteLine: false });
}
