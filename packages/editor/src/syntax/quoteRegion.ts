import type { BlockContext, Line } from './markdownParserTypes';
import { lineHolding, resultsKeptForRunningParse } from './readingAhead';

const QUOTE_MARKERS = /^(?:[ \t]*>[ \t]?)*/;
const QUOTE_MARKER = '>';
const LEADING_BLANKS = /^[ \t]*/;
const BLANK = /[ \t]/;
const TAB_WIDTH = 4;
const LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)])/;
/** Text further than this from a list marker is a code block, and the item's text starts one column after the marker. */
const LIST_TEXT_MAX_GAP = 4;
/** Enough of a list item's line to hold its leading blanks, its marker, the widest gap the preview keeps after it and a character of its text. */
const LIST_ITEM_OPENING_LENGTH = 20;
const HTML_BLOCK_NAMES = [
  'address',
  'article',
  'aside',
  'base',
  'basefont',
  'blockquote',
  'body',
  'caption',
  'center',
  'col',
  'colgroup',
  'dd',
  'details',
  'dialog',
  'dir',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'frame',
  'frameset',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'header',
  'hr',
  'html',
  'iframe',
  'legend',
  'li',
  'link',
  'main',
  'menu',
  'menuitem',
  'nav',
  'noframes',
  'ol',
  'optgroup',
  'option',
  'p',
  'param',
  'search',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'title',
  'tr',
  'track',
  'ul',
];
const LIST_START = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
/** Text this many columns past where its block's text starts is a code block. */
const CODE_INDENT = 4;
/** The preview's blocks that end a quote at a line without quote markers, which also end a table at any line. */
const LINES_THAT_END_A_QUOTE = [
  /^ {0,3}(?:`{3,}[^`]*$|~{3,})/,
  /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/,
  LIST_START,
  /^ {0,3}#{1,6}(?:[ \t]|$)/,
  /^ {0,3}<(?:(?:script|pre|style|textarea)(?:\s|>|$)|!--|\?|![A-Za-z]|!\[CDATA\[)/i,
  new RegExp(`^ {0,3}</?(?:${HTML_BLOCK_NAMES.join('|')})(?:\\s|/?>|$)`, 'i'),
];

export interface QuoteMarkers {
  readonly count: number;
  /** How many characters of the line the markers and the space after them take. */
  readonly length: number;
}

/** How many quotes hold the block being parsed. */
export function enclosingQuoteCount(context: BlockContext): number {
  let count = 0;
  for (let depth = 0; depth < context.depth; depth += 1) {
    if (context.parentType(depth).name === 'Blockquote') count += 1;
  }
  return count;
}

interface OpenBlock {
  /** For a list item, how far its text sits from the base it opened at. */
  readonly value: number;
  readonly from: number;
}

/** Columns counted from where the text of the quote before the list items starts. */
export interface QuoteListIndent {
  /** Where the text of the innermost list item before the quote starts, or 0 without one. */
  readonly textIndent: number;
  /** Where the text of the item holding that item starts, or 0 when no item holds it. */
  readonly parentTextIndent: number;
}

/**
 * For each quote holding the block being parsed, outermost first, how far in columns the text of the
 * list items between it and the quote before it sits, as the preview measures it. Lezer keeps the
 * list items in its private block stack.
 */
export function listIndentsBeforeQuotes(context: BlockContext): QuoteListIndent[] {
  const blocks = (context as unknown as { stack?: readonly OpenBlock[] }).stack;
  const indents: QuoteListIndent[] = [];
  let lezerIndent = 0;
  let itemIndents: QuoteListIndent = NO_LIST_INDENT;
  for (let depth = 0; depth < context.depth; depth += 1) {
    const name = context.parentType(depth).name;
    if (name === 'ListItem') {
      const item = blocks?.[depth];
      lezerIndent += item?.value ?? 0;
      const textIndent = (item && previewListIndentOf(item)) ?? lezerIndent;
      itemIndents = { textIndent, parentTextIndent: itemIndents.textIndent };
    }
    if (name === 'Blockquote') {
      indents.push(itemIndents);
      lezerIndent = 0;
      itemIndents = NO_LIST_INDENT;
    }
  }
  return indents;
}

const NO_LIST_INDENT: QuoteListIndent = { textIndent: 0, parentTextIndent: 0 };

/** Where a line stands as the preview reads it. */
interface PreviewPoint {
  readonly position: number;
  /** The column, counted from where the text of the quote before it starts. */
  readonly column: number;
  /** How far the preview shifts tab stops, set by the quote marker before the point. */
  readonly tabStopShift: number;
}

/**
 * Lezer measures a list item's text from where the quote before it ends, which after a tab differs
 * from the preview. The preview counts tab stops from a shift each quote marker sets, so the text is
 * measured again on the line the item opened on, reading its markers as the preview reads them.
 */
function previewListIndentOf(item: OpenBlock): number | undefined {
  const results = resultsKeptForRunningParse<number | null>(previewListIndentOf);
  const key = String(item.from);
  const known = results.get(key);
  if (known !== undefined) return known ?? undefined;
  const indent = measuredListIndentOf(item);
  results.set(key, indent ?? null);
  return indent;
}

function measuredListIndentOf(item: OpenBlock): number | undefined {
  const line = lineHolding(item.from, LIST_ITEM_OPENING_LENGTH);
  if (!line) return undefined;
  const itemStart = item.from - line.from;
  const markerStart = itemStart + (LEADING_BLANKS.exec(line.text.slice(itemStart))?.[0].length ?? 0);
  const marker = LIST_MARKER.exec(line.text.slice(markerStart))?.[0];
  const point = previewPointAt(line.text, markerStart);
  if (marker === undefined || !point) return undefined;
  return listTextIndent(line.text, point, marker.length);
}

/** Reads the quote and list markers before a position as the preview does. */
function previewPointAt(lineText: string, position: number): PreviewPoint | undefined {
  let point: PreviewPoint = { ...pastBlanks(lineText, { position: 0, column: 0 }, 0), tabStopShift: 0 };
  while (point.position < position) {
    const next =
      lineText[point.position] === QUOTE_MARKER
        ? pastQuoteMarker(lineText, point)
        : pastListMarker(lineText, point);
    if (!next) return undefined;
    point = next;
  }
  return point.position === position ? point : undefined;
}

/**
 * A space after the marker belongs to it. So does a tab that reaches only one column further; a wider
 * tab gives one column to the marker and shifts the tab stops of the blanks after it by one.
 */
function pastQuoteMarker(lineText: string, point: PreviewPoint): PreviewPoint {
  const afterMarker = point.position + 1;
  const isSpaceAfter = lineText[afterMarker] === ' ';
  const isTabAfter = lineText[afterMarker] === '\t';
  const isTabOneColumn = isTabAfter && (point.tabStopShift + point.column + 2) % TAB_WIDTH === 0;
  const isSpaceTaken = isSpaceAfter || isTabOneColumn;
  const textOrigin = point.column + 1 + (isSpaceTaken ? 1 : 0);
  const tabShiftOfBlanks = point.tabStopShift + (isTabAfter && !isTabOneColumn ? 1 : 0);
  const text = pastBlanks(
    lineText,
    { position: afterMarker + (isSpaceTaken ? 1 : 0), column: textOrigin },
    tabShiftOfBlanks,
  );
  return {
    position: text.position,
    column: text.column - textOrigin,
    tabStopShift: point.column + 1 + (isSpaceAfter || isTabAfter ? 1 : 0),
  };
}

function pastListMarker(lineText: string, point: PreviewPoint): PreviewPoint | undefined {
  const marker = LIST_MARKER.exec(lineText.slice(point.position))?.[0];
  if (marker === undefined) return undefined;
  const markerEnd = { position: point.position + marker.length, column: point.column + marker.length };
  return { ...pastBlanks(lineText, markerEnd, point.tabStopShift), tabStopShift: point.tabStopShift };
}

/** As in the preview: one column after the marker when no text follows or the text is a code block. */
function listTextIndent(lineText: string, point: PreviewPoint, markerLength: number): number {
  const markerEnd = point.column + markerLength;
  const text = pastBlanks(
    lineText,
    { position: point.position + markerLength, column: markerEnd },
    point.tabStopShift,
  );
  const gap = text.column - markerEnd;
  const isGapIgnored = text.position === lineText.length || gap > LIST_TEXT_MAX_GAP;
  return markerEnd + (isGapIgnored ? 1 : gap);
}

function pastBlanks(
  lineText: string,
  start: Omit<PreviewPoint, 'tabStopShift'>,
  tabStopShift: number,
): Omit<PreviewPoint, 'tabStopShift'> {
  let { position, column } = start;
  for (; BLANK.test(lineText[position] ?? ''); position += 1) {
    column += lineText[position] === '\t' ? TAB_WIDTH - ((column + tabStopShift) % TAB_WIDTH) : 1;
  }
  return { position, column };
}

export interface ContinuedQuotes {
  readonly count: number;
  /**
   * The line after the markers of the quotes it continues. Its leading blanks are measured from the
   * text of the list item before the next quote, as the preview measures the line's blocks.
   */
  readonly content: string;
  /** The next marker sits left of its list item's text, which ends that quote. */
  readonly isEndedByOutdentedMarker: boolean;
  /**
   * The line's text sits left of the item's text but at least four columns past the text of the item
   * holding that item's list, where the preview starts no list.
   */
  readonly isListStartIgnored: boolean;
}

/**
 * How many of the quotes the line continues with its markers, given the list indents before each
 * quote. As in the preview and Lezer, a marker left of its list item's text does not continue it. A
 * tab after a marker counts as one column, as in the preview.
 */
export function continuedQuotesOf(
  lineText: string,
  listIndents: readonly QuoteListIndent[],
): ContinuedQuotes {
  let position = 0;
  let baseColumn = 0;
  for (const [count, listIndent] of listIndents.entries()) {
    const markerPosition = position + (LEADING_BLANKS.exec(lineText.slice(position))?.[0].length ?? 0);
    const isMarker = lineText[markerPosition] === QUOTE_MARKER;
    const isOutdented = columnAt(lineText, markerPosition) < baseColumn + listIndent.textIndent;
    if (!isMarker || isOutdented) {
      return { count, isEndedByOutdentedMarker: isMarker, ...lazyTextOf(lineText, count, listIndent) };
    }
    position = markerPosition + quoteMarkerLengthAt(lineText, markerPosition);
    baseColumn = columnAt(lineText, markerPosition) + (position - markerPosition);
  }
  return {
    count: listIndents.length,
    content: lineText.slice(position),
    isEndedByOutdentedMarker: false,
    isListStartIgnored: false,
  };
}

/** The line past the markers of the quotes it continues, read as the preview reads them. */
function lazyTextOf(
  lineText: string,
  quoteCount: number,
  listIndent: QuoteListIndent,
): Pick<ContinuedQuotes, 'content' | 'isListStartIgnored'> {
  let point: PreviewPoint = { ...pastBlanks(lineText, { position: 0, column: 0 }, 0), tabStopShift: 0 };
  for (let index = 0; index < quoteCount; index += 1) point = pastQuoteMarker(lineText, point);
  return {
    content: ' '.repeat(Math.max(0, point.column - listIndent.textIndent)) + lineText.slice(point.position),
    isListStartIgnored:
      point.column - listIndent.parentTextIndent >= CODE_INDENT && point.column < listIndent.textIndent,
  };
}

/** The marker and the blank after it, which belongs to the marker. */
function quoteMarkerLengthAt(lineText: string, markerPosition: number): number {
  return BLANK.test(lineText[markerPosition + 1] ?? '') ? 2 : 1;
}

/** Lezer's columns: a tab reaches the next multiple of four. */
function columnAt(lineText: string, position: number): number {
  let column = 0;
  for (let index = 0; index < position; index += 1) {
    column += lineText[index] === '\t' ? TAB_WIDTH - (column % TAB_WIDTH) : 1;
  }
  return column;
}

/**
 * How many quotes the line continues with its own markers. Only a continued quote adds a marker to
 * the line; a quote that opens on it, or one it continues lazily, adds none.
 */
export function continuedQuoteCount(line: Line): number {
  return line.markers.length;
}

export function quoteMarkersOf(lineText: string): QuoteMarkers {
  const markers = QUOTE_MARKERS.exec(lineText)?.[0] ?? '';
  return { count: markers.split('>').length - 1, length: markers.length };
}

/**
 * A line without the quote's markers still belongs to the quote, as in the preview, unless it is
 * blank, follows an empty quote line or starts a block of its own.
 */
export function continuesQuoteLazily(lazyLine: LazyLine): boolean {
  const { content, isAfterEmptyQuoteLine, isListStartIgnored = false } = lazyLine;
  if (isAfterEmptyQuoteLine || content.trim() === '') return false;
  if (!isListStartIgnored) return !startsBlockThatEndsQuote(content);
  return !LINES_THAT_END_A_QUOTE.some((pattern) => pattern !== LIST_START && pattern.test(content));
}

export interface LazyLine {
  readonly content: string;
  readonly isAfterEmptyQuoteLine: boolean;
  readonly isListStartIgnored?: boolean;
}

/** Fences, rules, lists of any kind, headings and HTML blocks. */
export function startsBlockThatEndsQuote(content: string): boolean {
  return LINES_THAT_END_A_QUOTE.some((pattern) => pattern.test(content));
}
