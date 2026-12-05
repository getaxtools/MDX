import type { BlockContext, Line, MarkdownConfig } from './markdownParserTypes';

const CODE_INDENT_COLUMNS = 4;

/**
 * Reads the rest of a line as blank when a list marker is followed only by blanks, as the preview does.
 * Lezer counted those blanks as indent and opened a code block holding nothing but whitespace in the empty item.
 */
export const BLANK_AFTER_MARKER_SYNTAX: MarkdownConfig = {
  parseBlock: [{ name: 'BlankAfterMarker', parse: skipsBlankRestOfLine, before: 'IndentedCode' }],
};

function skipsBlankRestOfLine(context: BlockContext, line: Line): boolean {
  const isBlankRest = line.pos === line.text.length;
  if (!isBlankRest || line.indent < line.baseIndent + CODE_INDENT_COLUMNS) return false;
  // Lezer gives a later quote line's marker the whole tab after it, so inside a quote the
  // code block this line opens is what can keep the next lines as the preview reads them.
  if (isInsideQuote(context)) return false;
  context.nextLine();
  return true;
}

function isInsideQuote(context: BlockContext): boolean {
  for (let depth = 0; depth < context.depth; depth++) {
    if (context.parentType(depth).name === 'Blockquote') return true;
  }
  return false;
}
