import type { BlockContext, Line, MarkdownConfig } from './markdownParserTypes';

const QUOTE_MARKER = '>';
const TAB = '\t';
/** The marker and the one column of the tab after it that belongs to the marker. */
const MARKER_COLUMNS = 2;

/**
 * Opens a quote whose marker a tab follows as the preview does: one column of the tab belongs to the
 * marker and the rest to the text. Lezer gives the marker no part of the tab on the line that opens
 * the quote, so text it should read as a paragraph became a code block.
 */
export const QUOTE_TAB_SYNTAX: MarkdownConfig = {
  parseBlock: [{ name: 'QuoteTab', parse: opensQuoteFollowedByTab, before: 'Blockquote' }],
};

function opensQuoteFollowedByTab(context: BlockContext, line: Line): null | false {
  if (line.text[line.pos] !== QUOTE_MARKER || line.text[line.pos + 1] !== TAB) return false;
  const markerStart = context.lineStart + line.pos;
  context.startComposite('Blockquote', line.pos);
  context.addElement(context.elt('QuoteMark', markerStart, markerStart + 1));
  line.moveBaseColumn(line.indent + MARKER_COLUMNS);
  return null;
}
