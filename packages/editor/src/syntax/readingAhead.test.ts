import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import type { MarkdownConfig } from './markdownParserTypes';
import { READING_AHEAD, lineHolding, type DocumentLine } from './readingAhead';

const PARSE_TIMEOUT_MS = 5000;
/** Longer than one read of the document, so finding the line's start takes more than one. */
const LONG_LINE = 'x'.repeat(600);

interface LineRequest {
  readonly position: number;
  readonly lengthAfter: number;
}

function lineHoldingDuringParse(doc: string, request: LineRequest): DocumentLine | undefined {
  let found: DocumentLine | undefined;
  let isAsked = false;
  const askOnFirstLine: MarkdownConfig = {
    parseBlock: [
      {
        name: 'AskForLineHolding',
        parse: () => {
          if (!isAsked) found = lineHolding(request.position, request.lengthAfter);
          isAsked = true;
          return false;
        },
      },
    ],
  };
  const syntax = markdown({ base: markdownLanguage, extensions: [READING_AHEAD, askOnFirstLine] });
  const state = EditorState.create({ doc, extensions: [syntax] });
  ensureSyntaxTree(state, state.doc.length, PARSE_TIMEOUT_MS);
  return found;
}

describe('lineHolding', () => {
  it('reads the line from its start to the length past the position', () => {
    const doc = 'first\nsecond line\nthird';

    const line = lineHoldingDuringParse(doc, { position: doc.indexOf('cond'), lengthAfter: 'cond'.length });

    expect(line).toEqual({ from: doc.indexOf('second'), text: 'second' });
  });

  it('stops at the end of the line when the length reaches past it', () => {
    const doc = 'first\nsecond line\nthird';

    const line = lineHoldingDuringParse(doc, { position: doc.indexOf('line'), lengthAfter: 100 });

    expect(line).toEqual({ from: doc.indexOf('second'), text: 'second line' });
  });

  it('stops at the end of the document', () => {
    const doc = 'first\nlast';

    const line = lineHoldingDuringParse(doc, { position: doc.indexOf('ast'), lengthAfter: 100 });

    expect(line).toEqual({ from: doc.indexOf('last'), text: 'last' });
  });

  it('reads a line from a position at its start', () => {
    const doc = 'first\nsecond';

    const line = lineHoldingDuringParse(doc, { position: doc.indexOf('second'), lengthAfter: 100 });

    expect(line).toEqual({ from: doc.indexOf('second'), text: 'second' });
  });

  it('reads the first line from the start of the document', () => {
    const doc = 'first\nsecond';

    const line = lineHoldingDuringParse(doc, { position: 3, lengthAfter: 100 });

    expect(line).toEqual({ from: 0, text: 'first' });
  });

  it('finds a line start further back than one read', () => {
    const doc = `first\n${LONG_LINE}end\nnext`;

    const line = lineHoldingDuringParse(doc, { position: doc.indexOf('end'), lengthAfter: 1 });

    expect(line).toEqual({ from: doc.indexOf('x'), text: `${LONG_LINE}e` });
  });

  it('counts a line break as the end of the line before it', () => {
    const doc = 'first\nsecond';

    const line = lineHoldingDuringParse(doc, { position: doc.indexOf('\n'), lengthAfter: 100 });

    expect(line).toEqual({ from: 0, text: 'first' });
  });

  it('reads nothing outside a parse', () => {
    expect(lineHolding(0, 10)).toBeUndefined();
  });
});
