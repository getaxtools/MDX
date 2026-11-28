import type { BlockContext, Line } from './markdownParserTypes';

const QUOTE_MARKERS = /^(?:[ \t]*>[ \t]?)*/;
const QUOTE_MARKER = '>';
const LEADING_BLANKS = /^[ \t]*/;
const BLANK = /[ \t]/;
const TAB_WIDTH = 4;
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
/** The preview's blocks that end a quote at a line without quote markers, which also end a table at any line. */
const LINES_THAT_END_A_QUOTE = [
  /^ {0,3}(?:`{3,}[^`]*$|~{3,})/,
  /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/,
  /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/,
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

/**
 * For each quote holding the block being parsed, outermost first, how far in columns the text of the
 * list items between it and the quote before it sits. Lezer keeps that width in its private block
 * stack, as the value of each list item.
 */
export function listIndentsBeforeQuotes(context: BlockContext): number[] {
  const blocks = (context as unknown as { stack?: readonly { value: number }[] }).stack;
  const indents: number[] = [];
  let indent = 0;
  for (let depth = 0; depth < context.depth; depth += 1) {
    const name = context.parentType(depth).name;
    if (name === 'ListItem') indent += blocks?.[depth]?.value ?? 0;
    if (name === 'Blockquote') {
      indents.push(indent);
      indent = 0;
    }
  }
  return indents;
}

export interface ContinuedQuotes {
  readonly count: number;
  /** The line after the markers of the quotes it continues. */
  readonly content: string;
  /** The next marker sits left of its list item's text, which ends that quote. */
  readonly isEndedByOutdentedMarker: boolean;
}

/**
 * How many of the quotes the line continues with its markers, given the list indents before each
 * quote. As in the preview and Lezer, a marker left of its list item's text does not continue it. A
 * tab after a marker counts as one column, as in the preview.
 */
export function continuedQuotesOf(lineText: string, listIndents: readonly number[]): ContinuedQuotes {
  let position = 0;
  let baseColumn = 0;
  for (const [count, listIndent] of listIndents.entries()) {
    const markerPosition = position + (LEADING_BLANKS.exec(lineText.slice(position))?.[0].length ?? 0);
    const isMarker = lineText[markerPosition] === QUOTE_MARKER;
    const isOutdented = columnAt(lineText, markerPosition) < baseColumn + listIndent;
    if (!isMarker || isOutdented) {
      return { count, content: lineText.slice(position), isEndedByOutdentedMarker: isMarker };
    }
    position = markerPosition + (BLANK.test(lineText[markerPosition + 1] ?? '') ? 2 : 1);
    baseColumn = columnAt(lineText, markerPosition) + (position - markerPosition);
  }
  return { count: listIndents.length, content: lineText.slice(position), isEndedByOutdentedMarker: false };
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
export function continuesQuoteLazily(content: string, isAfterEmptyQuoteLine: boolean): boolean {
  if (isAfterEmptyQuoteLine || content.trim() === '') return false;
  return !startsBlockThatEndsQuote(content);
}

/** Fences, rules, lists of any kind, headings and HTML blocks. */
export function startsBlockThatEndsQuote(content: string): boolean {
  return LINES_THAT_END_A_QUOTE.some((pattern) => pattern.test(content));
}
