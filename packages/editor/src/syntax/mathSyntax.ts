import { tags } from '@lezer/highlight';
import type { BlockContext, InlineContext, Line, MarkdownConfig } from './markdownParserTypes';
import {
  continuedQuoteCount,
  continuesQuoteLazily,
  enclosingQuoteCount,
  quoteMarkersOf,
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
      endLeaf: (context, line) => displayMathClosing(context, line, continuedQuoteCount(line)) !== undefined,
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
  const closing = displayMathClosing(context, line, enclosingQuoteCount(context));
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
 * no further than the end of the quotes holding the math. A line ending a paragraph counts only the
 * quotes it continues: without its marker it has left the quote, as in the preview.
 */
function displayMathClosing(
  context: BlockContext,
  line: Line,
  quotesHoldingMath: number,
): ClosingLine | undefined {
  if (line.indent - line.baseIndent >= CODE_BLOCK_INDENT) return undefined;
  if (!line.text.startsWith(DISPLAY_DELIMITER, line.pos)) return undefined;
  const afterOpening = line.text.slice(line.pos + DISPLAY_DELIMITER.length);
  if (afterOpening.trimEnd().endsWith(DISPLAY_DELIMITER)) return closingIn(context.lineStart, line.text);
  return closingInQuotes(lineStartAfter(context.lineStart, line.text), quotesHoldingMath);
}

/**
 * Like the preview, the search runs to the end of the document, or to the end of the quotes that hold
 * the math, a quote line without markers counting as the preview counts it. Only an empty line of the
 * holding quotes themselves ends them at the next line without markers; a nested quote's does not.
 *
 * Searches from different lines meet the same lines again, and a lazy `$$` line starts a search of its
 * own, so each line keeps its result for the parse: a document that never closes its math is read
 * once per quote level, not once per line.
 */
function closingInQuotes(lineStart: number, quoteCount: number): ClosingLine | undefined {
  const results = resultsKeptForRunningParse<ClosingLine | null>(closingInQuotes);
  const searchedFrom: string[] = [];
  let closing: ClosingLine | null = null;
  let isAfterEmptyQuoteLine = false;
  for (const next of linesFrom(lineStart)) {
    const key = [next.from, quoteCount, isAfterEmptyQuoteLine].join(' ');
    const known = results.get(key);
    if (known !== undefined) {
      closing = known;
      break;
    }
    searchedFrom.push(key);
    const step = searchStepAt(next, quoteCount, isAfterEmptyQuoteLine);
    if (step.isEnd) {
      closing = step.closing;
      break;
    }
    isAfterEmptyQuoteLine = step.isEmptyQuoteLine;
  }
  for (const key of searchedFrom) results.set(key, closing);
  return closing ?? undefined;
}

type SearchStep =
  | { readonly isEnd: true; readonly closing: ClosingLine | null }
  | { readonly isEnd: false; readonly isEmptyQuoteLine: boolean };

function searchStepAt(next: DocumentLine, quoteCount: number, isAfterEmptyQuoteLine: boolean): SearchStep {
  const markers = quoteMarkersOf(next.text);
  const content = next.text.slice(markers.length);
  if (markers.count < quoteCount && !continuesQuote(next, content, isAfterEmptyQuoteLine)) {
    return { isEnd: true, closing: null };
  }
  if (next.text.trimEnd().endsWith(DISPLAY_DELIMITER)) {
    return { isEnd: true, closing: closingIn(next.from, next.text) };
  }
  return { isEnd: false, isEmptyQuoteLine: markers.count === quoteCount && content.trim() === '' };
}

/**
 * A `$$` line that opens display math of its own ends the quote instead of continuing it, as in the
 * preview, which looks for that math's closing line only within the quotes the line itself continues.
 */
function continuesQuote(next: DocumentLine, content: string, isAfterEmptyQuoteLine: boolean): boolean {
  if (!continuesQuoteLazily(content, isAfterEmptyQuoteLine)) return false;
  const opening = /^ {0,3}\$\$/.exec(content);
  if (!opening) return true;
  if (content.slice(opening[0].length).trimEnd().endsWith(DISPLAY_DELIMITER)) return false;
  return closingInQuotes(lineStartAfter(next.from, next.text), quoteMarkersOf(next.text).count) === undefined;
}

function lineStartAfter(lineStart: number, lineText: string): number {
  return lineStart + lineText.length + 1;
}

function closingIn(lineStart: number, lineText: string): ClosingLine {
  return { from: lineStart, end: lineStart + lineText.trimEnd().length };
}
