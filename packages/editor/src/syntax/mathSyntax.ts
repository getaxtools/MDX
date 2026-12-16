import { tags } from '@lezer/highlight';
import type { BlockContext, InlineContext, Line, MarkdownConfig } from './markdownParserTypes';
import {
  continuedQuoteCount,
  continuedQuotesOf,
  continuesQuoteLazily,
  listIndentsBeforeQuotes,
  quoteMarkersOf,
  type QuoteListIndent,
} from './quoteRegion';
import { linesFrom, resultsKeptForRunningParse, type DocumentLine } from './readingAhead';

const DOLLAR = '$';
const DOLLAR_CODE = DOLLAR.charCodeAt(0);
const DISPLAY_DELIMITER = '$$';
const WHITESPACE = /\s/;
const DIGIT = /\d/;
const CODE_BLOCK_INDENT = 4;

interface ClosingLine {
  /** Where the closing line starts. */
  readonly from: number;
  /** Where its closing `$$` ends. */
  readonly end: number;
}

/**
 * `$…$` and `$$…$$` with the preview's dollar rules, so Rich text and the preview agree on what is
 * math: `InlineMath` inside a line and `DisplayMath` on lines of its own, each delimiter a `MathMark`.
 */
export const MATH_SYNTAX: MarkdownConfig = {
  defineNodes: [
    { name: 'InlineMath' },
    { name: 'DisplayMath', block: true },
    { name: 'MathMark', style: tags.processingInstruction },
  ],
  parseInline: [{ name: 'InlineMath', parse: parseInlineMath, before: 'Escape' }],
  parseBlock: [
    {
      name: 'DisplayMath',
      parse: parseDisplayMath,
      endLeaf: (context, line) =>
        displayMathClosing(context, line, () =>
          listIndentsBeforeQuotes(context).slice(0, continuedQuoteCount(line)),
        ) !== undefined,
      before: 'FencedCode',
    },
  ],
};

function parseInlineMath(context: InlineContext, next: number, start: number): number {
  if (next !== DOLLAR_CODE) return -1;
  const source = context.slice(start, context.end);
  const delimiter = source.startsWith(DISPLAY_DELIMITER) ? DISPLAY_DELIMITER : DOLLAR;
  const contentEnd =
    delimiter === DISPLAY_DELIMITER
      ? findClosingDisplayDelimiter(source, delimiter.length)
      : findClosingInlineDelimiter(source, delimiter.length);
  if (contentEnd === -1) return -1;
  const end = start + contentEnd + delimiter.length;
  return context.addElement(
    context.elt('InlineMath', start, end, [
      context.elt('MathMark', start, start + delimiter.length),
      context.elt('MathMark', end - delimiter.length, end),
    ]),
  );
}

/** A single `$` closes only when it hugs the math, so prices such as "$5 and $10" stay text. */
function findClosingInlineDelimiter(source: string, contentStart: number): number {
  const firstCharacter = source[contentStart];
  if (firstCharacter === undefined || WHITESPACE.test(firstCharacter) || firstCharacter === DOLLAR) return -1;
  for (let index = contentStart + 1; index < source.length; index += 1) {
    if (isClosingDollar(source, index)) return index;
  }
  return -1;
}

function isClosingDollar(source: string, index: number): boolean {
  const previous = source[index - 1] ?? ' ';
  const isEscaped = previous === '\\';
  const isBeforeDigit = DIGIT.test(source[index + 1] ?? '');
  return source[index] === DOLLAR && !isEscaped && !WHITESPACE.test(previous) && !isBeforeDigit;
}

function findClosingDisplayDelimiter(source: string, contentStart: number): number {
  const end = source.indexOf(DISPLAY_DELIMITER, contentStart);
  return end > contentStart && source.slice(contentStart, end).trim() !== '' ? end : -1;
}

function parseDisplayMath(context: BlockContext, line: Line): boolean {
  const closing = displayMathClosing(context, line, () => listIndentsBeforeQuotes(context));
  if (!closing) return false;
  const from = context.lineStart + line.pos;
  const marks = [context.elt('MathMark', from, from + DISPLAY_DELIMITER.length)];
  while (context.lineStart < closing.from && context.nextLine()) marks.push(...line.markers);
  marks.push(context.elt('MathMark', closing.end - DISPLAY_DELIMITER.length, closing.end));
  const end = context.lineStart + line.text.length;
  context.nextLine();
  context.addElement(context.elt('DisplayMath', from, end, marks));
  return true;
}

/**
 * A line starting with `$$` opens display math only when a line ending with `$$` closes it, searching
 * no further than the end of the quotes holding the math, each given by the list indent before it. A
 * line ending a paragraph counts only the quotes it continues: without its marker it has left the
 * quote, as in the preview. The indents are measured only for a `$$` line, since measuring reads back
 * to where each list item opened.
 */
function displayMathClosing(
  context: BlockContext,
  line: Line,
  listIndentsOf: () => readonly QuoteListIndent[],
): ClosingLine | undefined {
  if (line.indent - line.baseIndent >= CODE_BLOCK_INDENT) return undefined;
  if (!line.text.startsWith(DISPLAY_DELIMITER, line.pos)) return undefined;
  const afterOpening = line.text.slice(line.pos + DISPLAY_DELIMITER.length);
  if (afterOpening.trimEnd().endsWith(DISPLAY_DELIMITER)) return closingIn(context.lineStart, line.text);
  return closingInQuotes(lineStartAfter(context.lineStart, line.text), listIndentsOf());
}

/**
 * Like the preview, the search runs to the end of the document, or to the end of the quotes that hold
 * the math, a quote line without markers counting as the preview counts it. Only an empty line of the
 * holding quotes themselves ends them at the next line without markers; a nested quote's does not. A
 * marker left of its list item's text ends its quote and the quotes inside it.
 *
 * Searches from different lines meet the same lines again, and a lazy `$$` line starts a search of its
 * own, so each line keeps its result for the parse: a document that never closes its math is read
 * once per quote level, not once per line.
 */
function closingInQuotes(
  lineStart: number,
  listIndents: readonly QuoteListIndent[],
): ClosingLine | undefined {
  const results = resultsKeptForRunningParse<ClosingLine | null>(closingInQuotes);
  const searchedFrom: string[] = [];
  let closing: ClosingLine | null = null;
  let isAfterEmptyQuoteLine = false;
  for (const next of linesFrom(lineStart)) {
    const key = [next.from, listIndentsKey(listIndents), isAfterEmptyQuoteLine].join(' ');
    const known = results.get(key);
    if (known !== undefined) {
      closing = known;
      break;
    }
    searchedFrom.push(key);
    const step = searchStepAt(next, listIndents, isAfterEmptyQuoteLine);
    if (step.isEnd) {
      closing = step.closing;
      break;
    }
    isAfterEmptyQuoteLine = step.isEmptyQuoteLine;
  }
  for (const key of searchedFrom) results.set(key, closing);
  return closing ?? undefined;
}

function listIndentsKey(listIndents: readonly QuoteListIndent[]): string {
  return listIndents
    .map(({ textIndent, parentTextIndent }) => [parentTextIndent, textIndent].join(':'))
    .join(',');
}

type SearchStep =
  | { readonly isEnd: true; readonly closing: ClosingLine | null }
  | { readonly isEnd: false; readonly isEmptyQuoteLine: boolean };

function searchStepAt(
  next: DocumentLine,
  listIndents: readonly QuoteListIndent[],
  isAfterEmptyQuoteLine: boolean,
): SearchStep {
  const continued = continuedQuotesOf(next.text, listIndents);
  const isOutsideQuotes =
    continued.count < listIndents.length &&
    (continued.isEndedByOutdentedMarker ||
      !continuesQuote(
        next,
        {
          content: continued.content,
          listIndents: listIndents.slice(0, continued.count),
          isListStartIgnored: continued.isListStartIgnored,
        },
        isAfterEmptyQuoteLine,
      ));
  if (isOutsideQuotes) return { isEnd: true, closing: null };
  if (next.text.trimEnd().endsWith(DISPLAY_DELIMITER)) {
    return { isEnd: true, closing: closingIn(next.from, next.text) };
  }
  const markers = quoteMarkersOf(next.text);
  const isEmptyQuoteLine =
    markers.count === listIndents.length && next.text.slice(markers.length).trim() === '';
  return { isEnd: false, isEmptyQuoteLine };
}

interface LineInQuotes {
  /** The line after the markers of the quotes it continues. */
  readonly content: string;
  /** The list indents before the quotes it continues. */
  readonly listIndents: readonly QuoteListIndent[];
  /** The line sits where the preview starts no list, so a list marker on it continues the quote. */
  readonly isListStartIgnored: boolean;
}

/**
 * A `$$` line that opens display math of its own ends the quote instead of continuing it, as in the
 * preview, which looks for that math's closing line only within the quotes the line itself continues.
 */
function continuesQuote(next: DocumentLine, inQuotes: LineInQuotes, isAfterEmptyQuoteLine: boolean): boolean {
  const { content, isListStartIgnored } = inQuotes;
  if (!continuesQuoteLazily({ content, isAfterEmptyQuoteLine, isListStartIgnored })) return false;
  const opening = /^ {0,3}\$\$/.exec(content);
  if (!opening) return true;
  if (content.slice(opening[0].length).trimEnd().endsWith(DISPLAY_DELIMITER)) return false;
  return closingInQuotes(lineStartAfter(next.from, next.text), inQuotes.listIndents) === undefined;
}

function lineStartAfter(lineStart: number, lineText: string): number {
  return lineStart + lineText.length + 1;
}

function closingIn(lineStart: number, lineText: string): ClosingLine {
  return { from: lineStart, end: lineStart + lineText.trimEnd().length };
}
