import type { BlockContext, Line, MarkdownConfig, ParseInput } from './markdownParserTypes';

export interface DocumentLine {
  /** Where the line starts in the document. */
  readonly from: number;
  readonly text: string;
}

const READ_LENGTH = 256;

let inputOfRunningParse: ParseInput | undefined;

/**
 * Math and front matter count only once their closing line exists, as in the preview, but a block
 * parser sees one line at a time. The text of the parse that is running is kept here, for the length
 * of each parsing step, so their parsers can look ahead.
 */
export const READING_AHEAD: MarkdownConfig = {
  wrap: (parse, input) => ({
    get parsedPos() {
      return parse.parsedPos;
    },
    get stoppedAt() {
      return parse.stoppedAt;
    },
    stopAt: (position) => {
      parse.stopAt(position);
    },
    advance: () => {
      const outerInput = inputOfRunningParse;
      inputOfRunningParse = input;
      try {
        return parse.advance();
      } finally {
        inputOfRunningParse = outerInput;
      }
    },
  }),
};

const resultsOfParses = new WeakMap<ParseInput, Map<object, Map<string, unknown>>>();

/**
 * What a parser read ahead in the parse that is running, kept for that parse alone, whose text does
 * not change while it runs. Each owner keeps its own results.
 */
export function resultsKeptForRunningParse<Result>(owner: object): Map<string, Result> {
  const input = inputOfRunningParse;
  if (!input) return new Map();
  let resultsOfOwners = resultsOfParses.get(input);
  if (!resultsOfOwners) {
    resultsOfOwners = new Map();
    resultsOfParses.set(input, resultsOfOwners);
  }
  let results = resultsOfOwners.get(owner);
  if (!results) {
    results = new Map();
    resultsOfOwners.set(owner, results);
  }
  return results as Map<string, Result>;
}

/** The lines after the current one, read only as far as the caller goes. */
export function linesAfter(context: BlockContext, line: Line): Generator<DocumentLine, void, undefined> {
  return linesFrom(context.lineStart + line.text.length + 1);
}

/** The lines from a line start to the end of the document, read only as far as the caller goes. */
export function* linesFrom(lineStart: number): Generator<DocumentLine, void, undefined> {
  const input = inputOfRunningParse;
  if (!input) return;
  for (let from = lineStart; from <= input.length;) {
    const text = lineTextAt(input, from);
    yield { from, text };
    from += text.length + 1;
  }
}

/**
 * The line of the running parse that holds a position, read from its start to a length past the
 * position or to its end, whichever comes first, or nothing outside a parse.
 */
export function lineHolding(position: number, lengthAfter: number): DocumentLine | undefined {
  const input = inputOfRunningParse;
  if (!input) return undefined;
  const from = lineStartBefore(input, position);
  const text = input.read(from, Math.min(input.length, position + lengthAfter));
  const lineBreak = text.indexOf('\n', position - from);
  return { from, text: lineBreak === -1 ? text : text.slice(0, lineBreak) };
}

function lineStartBefore(input: ParseInput, position: number): number {
  for (let to = position; to > 0;) {
    const readFrom = Math.max(0, to - READ_LENGTH);
    const lineBreak = input.read(readFrom, to).lastIndexOf('\n');
    if (lineBreak !== -1) return readFrom + lineBreak + 1;
    to = readFrom;
  }
  return 0;
}

// `read`, not `chunk`: the editor's input reads chunks through one forward-only cursor that the
// block parser shares, so a chunk read ahead would hand the parser the wrong text afterwards.
function lineTextAt(input: ParseInput, lineStart: number): string {
  let text = '';
  for (let position = lineStart; position < input.length; position += READ_LENGTH) {
    const piece = input.read(position, Math.min(position + READ_LENGTH, input.length));
    const lineBreak = piece.indexOf('\n');
    if (lineBreak !== -1) return text + piece.slice(0, lineBreak);
    text += piece;
  }
  return text;
}
