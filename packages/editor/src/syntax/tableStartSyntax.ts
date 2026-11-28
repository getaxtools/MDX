import { isHeldLazily } from './lazyLines';
import type { BlockContext, LeafBlock, LeafBlockParser, Line, MarkdownConfig } from './markdownParserTypes';
import { enclosingQuoteCount } from './quoteRegion';

const PIPE = '|';
const BACKSLASH = '\\';
const CODE_BLOCK_INDENT = 4;
/** Lezer's delimiter row. */
const DELIMITER_ROW = /^[>\s]*\|?(\s*:?-+:?\s*\|)+(\s*:?-+:?\s*)?$/;
const DELIMITER_ROW_START = /^[-:|]/;
const LEADING_SPACES = /^ */;
const QUOTE_MARKER = /^[ \t]*>[ \t]?/;
const BULLET_MARKER = /^-[ \t]/;
const TRAILING_BLANKS = /[ \t]+$/;

/** Lezer's table parser, which holds the table's rows. */
type TableParser = LeafBlockParser & { rows?: unknown };

/**
 * Starts a table only where the preview starts one: its delimiter row must continue every quote and
 * list item that holds the header row, or the two lines stay paragraph text. A header row and its
 * delimiter row also start a table in the middle of a paragraph whose first line has pipes. A
 * delimiter row may end in blanks after its last pipe, but not be indented as code.
 */
export const TABLE_START_SYNTAX: MarkdownConfig = {
  parseBlock: [
    { name: 'TableStart', endLeaf: endsParagraphWhereTableStarts },
    { name: 'TableDelimiterIndent', leaf: refusesDelimiterRowIndentedAsCode, before: 'Table' },
    { name: 'TableDelimiterBlanks', leaf: readsDelimiterRowWithoutTrailingBlanks, after: 'Table' },
  ],
};

/** Lezer calls this parser before its own on each line, so its table parser finds no delimiter row there. */
function refusesDelimiterRowIndentedAsCode(_context: BlockContext, leaf: LeafBlock): LeafBlockParser {
  let isUnderHeader = true;
  return {
    nextLine: (_lineContext, line) => {
      if (isUnderHeader && isIndentedAsCode(line)) markNoTable(leaf);
      isUnderHeader = false;
      return false;
    },
    finish: () => false,
  };
}

/**
 * Lezer's delimiter row takes no blanks after its last pipe, which the preview trims. Lezer calls
 * this parser after its own on each line, so when it has just refused the line under the header for
 * those blanks, Lezer's table parser reads the line again without them.
 */
function readsDelimiterRowWithoutTrailingBlanks(
  _context: BlockContext,
  leaf: LeafBlock,
): LeafBlockParser | null {
  const [tableParser] = tableParsersOf(leaf);
  if (!tableParser) return null;
  let isUnderHeader = true;
  return {
    nextLine: (context, line) => {
      if (isUnderHeader && tableParser.rows === false && isDelimiterRowEndingInBlanks(context, line)) {
        tableParser.rows = null;
        tableParser.nextLine(context, withoutTrailingBlanks(line), leaf);
      }
      isUnderHeader = false;
      return false;
    },
    finish: () => false,
  };
}

function isDelimiterRowEndingInBlanks(context: BlockContext, line: Line): boolean {
  const rowText = line.text.slice(line.pos);
  const trimmedRowText = trimTrailingBlanks(rowText);
  return (
    trimmedRowText !== rowText &&
    !isIndentedAsCode(line) &&
    !isHeldLazily(context, line) &&
    DELIMITER_ROW_START.test(trimmedRowText) &&
    DELIMITER_ROW.test(trimmedRowText)
  );
}

function isIndentedAsCode(line: Line): boolean {
  return line.indent >= line.baseIndent + CODE_BLOCK_INDENT;
}

function withoutTrailingBlanks(line: Line): Line {
  return Object.assign(Object.create(line) as Line, { text: trimTrailingBlanks(line.text) });
}

/** Only spaces and tabs, as the preview trims, not every Unicode space. */
function trimTrailingBlanks(text: string): string {
  return text.replace(TRAILING_BLANKS, '');
}

/**
 * Lezer asks every end check before its leaf parsers read the line, so the table parser can be told
 * here that the paragraph is no table.
 */
function endsParagraphWhereTableStarts(context: BlockContext, line: Line, leaf: LeafBlock): boolean {
  if (isHeldLazily(context, line)) {
    markNoTable(leaf);
    return false;
  }
  const isTableStartLezerRefuses = isTextWithPipes(leaf, line) || isTextAboveRowEndingInBlanks(context, leaf);
  return isTableStartLezerRefuses && startsTable(context, line);
}

/** Lezer's own check ends paragraph text without pipes above a delimiter row, unless that row ends in blanks. */
function isTextAboveRowEndingInBlanks(context: BlockContext, leaf: LeafBlock): boolean {
  const nextLine = context.peekLine();
  return tableParsersOf(leaf).length === 0 && TRAILING_BLANKS.test(nextLine);
}

/**
 * Lezer's table parser holds null rows until it reads the line under the header, and false rows once
 * that line is no delimiter row. Kept in the leaf, it also stops Lezer's own check from starting a
 * table on a later line, which this module does instead.
 */
function markNoTable(leaf: LeafBlock): void {
  for (const parser of tableParsersOf(leaf)) {
    if (parser.rows === null) parser.rows = false;
  }
}

/** A paragraph whose first line has pipes, under which Lezer has found, or will find, no delimiter row. */
function isTextWithPipes(leaf: LeafBlock, line: Line): boolean {
  return tableParsersOf(leaf).some(
    (parser) =>
      parser.rows === false ||
      (parser.rows === null && !isDelimiterRowFor(leaf.content, line.text.slice(line.pos))),
  );
}

function tableParsersOf(leaf: LeafBlock): TableParser[] {
  return (leaf.parsers as TableParser[]).filter((parser) => 'rows' in parser);
}

function isDelimiterRowFor(headerRow: string, lineText: string): boolean {
  const rowText = trimTrailingBlanks(lineText);
  return (
    DELIMITER_ROW_START.test(rowText) &&
    DELIMITER_ROW.test(rowText) &&
    cellCountOf(headerRow, 0) === cellCountOf(rowText, 0)
  );
}

/** The line is a header row whose delimiter row follows, in the same quotes and list items. */
function startsTable(context: BlockContext, line: Line): boolean {
  if (!hasPipe(line.text, line.basePos)) return false;
  const rowText = textInSameBlocks(context, line, context.peekLine());
  if (rowText === null || BULLET_MARKER.test(rowText)) return false;
  return isDelimiterRowFor(line.text.slice(line.basePos), rowText);
}

/**
 * The next line without the markers of the quotes that hold the paragraph, or without the indent of
 * its list item, or null when the line does not continue them. Only quotes count their markers, and
 * only list items their indent, so a paragraph held by both keeps Lezer's result.
 */
function textInSameBlocks(context: BlockContext, line: Line, nextLine: string): string | null {
  const quoteCount = enclosingQuoteCount(context);
  if (quoteCount === context.depth - 1) {
    const content = withoutQuoteMarkers(nextLine, quoteCount);
    return content !== null && indentOf(content) < CODE_BLOCK_INDENT ? content.trimStart() : null;
  }
  if (quoteCount > 0) return null;
  const indent = indentOf(nextLine);
  const isInListItem = indent >= line.baseIndent && indent < line.baseIndent + CODE_BLOCK_INDENT;
  return isInListItem ? nextLine.trimStart() : null;
}

function withoutQuoteMarkers(text: string, count: number): string | null {
  let rest = text;
  for (let index = 0; index < count; index += 1) {
    const marker = QUOTE_MARKER.exec(rest);
    if (!marker) return null;
    rest = rest.slice(marker[0].length);
  }
  return rest;
}

/** Leading spaces, with a tab after them counted as a whole code block indent. */
function indentOf(text: string): number {
  const spaces = LEADING_SPACES.exec(text)?.[0].length ?? 0;
  return text[spaces] === '\t' ? CODE_BLOCK_INDENT : spaces;
}

function hasPipe(text: string, start: number): boolean {
  for (let index = start; index < text.length; index += 1) {
    if (text[index] === PIPE) return true;
    if (text[index] === BACKSLASH) index += 1;
  }
  return false;
}

/** Counts cells as Lezer does: pipes split them, and pipes at the ends of the row add none. */
function cellCountOf(text: string, start: number): number {
  let count = 0;
  let isFirstPipe = true;
  let isInCell = false;
  let isEscaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (character === PIPE && !isEscaped) {
      if (!isFirstPipe || isInCell) count += 1;
      isFirstPipe = false;
      isInCell = false;
    } else if (isEscaped || !isBlank(character)) {
      isInCell = true;
    }
    isEscaped = !isEscaped && character === BACKSLASH;
  }
  return isInCell ? count + 1 : count;
}

function isBlank(character: string | undefined): boolean {
  return character === ' ' || character === '\t';
}
