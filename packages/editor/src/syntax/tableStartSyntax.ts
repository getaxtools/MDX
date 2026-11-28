import { isHeldLazily } from './lazyLines';
import type { BlockContext, LeafBlock, Line, MarkdownConfig } from './markdownParserTypes';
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

/**
 * Starts a table only where the preview starts one: its delimiter row must continue every quote and
 * list item that holds the header row, or the two lines stay paragraph text. A header row and its
 * delimiter row also start a table in the middle of a paragraph whose first line has pipes.
 */
export const TABLE_START_SYNTAX: MarkdownConfig = {
  parseBlock: [{ name: 'TableStart', endLeaf: endsParagraphWhereTableStarts }],
};

/**
 * Lezer asks every end check before its leaf parsers read the line, so the table parser can be told
 * here that the paragraph is no table.
 */
function endsParagraphWhereTableStarts(context: BlockContext, line: Line, leaf: LeafBlock): boolean {
  if (isHeldLazily(context, line)) {
    markNoTable(leaf);
    return false;
  }
  return isTextWithPipes(leaf, line) && startsTable(context, line);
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

function tableParsersOf(leaf: LeafBlock): { rows?: unknown }[] {
  return (leaf.parsers as { rows?: unknown }[]).filter((parser) => 'rows' in parser);
}

function isDelimiterRowFor(headerRow: string, lineText: string): boolean {
  return (
    DELIMITER_ROW_START.test(lineText) &&
    DELIMITER_ROW.test(lineText) &&
    cellCountOf(headerRow, 0) === cellCountOf(lineText, 0)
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
