import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { markdownSyntax } from './markdownSyntax';

const PARSE_TIMEOUT_MS = 5000;
const NODES = new Set([
  'Blockquote',
  'QuoteMark',
  'BulletList',
  'OrderedList',
  'ListItem',
  'Paragraph',
  'CodeBlock',
]);

function nodesOf(doc: string): string[] {
  const state = EditorState.create({ doc, extensions: [markdownSyntax()] });
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_TIMEOUT_MS);
  if (!tree) throw new Error('The syntax tree did not finish');
  const nodes: string[] = [];
  tree.iterate({
    enter: (node) => {
      if (NODES.has(node.name))
        nodes.push(`${node.name} ${JSON.stringify(state.sliceDoc(node.from, node.to))}`);
    },
  });
  return nodes;
}

describe('a tab after the marker on the line that opens a quote', () => {
  it('text one space after the tab is a paragraph, as in the preview', () => {
    expect(nodesOf('>\t a')).toEqual(['Blockquote ">\\t a"', 'QuoteMark ">"', 'Paragraph "a"']);
  });

  it('text two spaces after the tab is a code block, as in the preview', () => {
    expect(nodesOf('>\t  a')).toEqual(['Blockquote ">\\t  a"', 'QuoteMark ">"', 'CodeBlock "a"']);
  });

  it('text right after the tab stays a paragraph', () => {
    expect(nodesOf('>\ta')).toEqual(['Blockquote ">\\ta"', 'QuoteMark ">"', 'Paragraph "a"']);
  });

  it('text after two tabs stays a code block', () => {
    expect(nodesOf('>\t\ta')).toEqual(['Blockquote ">\\t\\ta"', 'QuoteMark ">"', 'CodeBlock "a"']);
  });

  it('a quote in an ordered list item holds a paragraph after the tab, as in the preview', () => {
    expect(nodesOf('1. >\ta')).toEqual([
      'OrderedList "1. >\\ta"',
      'ListItem "1. >\\ta"',
      'Blockquote ">\\ta"',
      'QuoteMark ">"',
      'Paragraph "a"',
    ]);
  });

  it('a quote two spaces after a bullet holds a paragraph after the tab, as in the preview', () => {
    expect(nodesOf('-  >\ta')).toEqual([
      'BulletList "-  >\\ta"',
      'ListItem "-  >\\ta"',
      'Blockquote ">\\ta"',
      'QuoteMark ">"',
      'Paragraph "a"',
    ]);
  });

  it('a quote inside a quote holds a paragraph after the tab, as in the preview', () => {
    expect(nodesOf('>\t>\t a')).toEqual([
      'Blockquote ">\\t>\\t a"',
      'QuoteMark ">"',
      'Blockquote ">\\t a"',
      'QuoteMark ">"',
      'Paragraph "a"',
    ]);
  });

  it('a quote that interrupts a paragraph holds a paragraph after the tab, as in the preview', () => {
    expect(nodesOf('a\n>\t b')).toEqual([
      'Paragraph "a"',
      'Blockquote ">\\t b"',
      'QuoteMark ">"',
      'Paragraph "b"',
    ]);
  });

  it('the next line with a marker continues the paragraph', () => {
    expect(nodesOf('>\t a\n> b')).toEqual([
      'Blockquote ">\\t a\\n> b"',
      'QuoteMark ">"',
      'Paragraph "a\\n> b"',
      'QuoteMark ">"',
    ]);
  });

  it('a list right after the tab stays a list', () => {
    expect(nodesOf('>\t- a')).toEqual([
      'Blockquote ">\\t- a"',
      'QuoteMark ">"',
      'BulletList "- a"',
      'ListItem "- a"',
      'Paragraph "a"',
    ]);
  });

  it('a list item opened right after the tab keeps its indented text after an empty line, as in the preview', () => {
    expect(nodesOf('>\t- a\n>\n>     b')).toEqual([
      'Blockquote ">\\t- a\\n>\\n>     b"',
      'QuoteMark ">"',
      'BulletList "- a\\n>\\n>     b"',
      'ListItem "- a\\n>\\n>     b"',
      'Paragraph "a"',
      'QuoteMark ">"',
      'QuoteMark ">"',
      'Paragraph "b"',
    ]);
  });

  it('a list three spaces after the tab is a code block, as in the preview', () => {
    expect(nodesOf('>\t   - a')).toEqual(['Blockquote ">\\t   - a"', 'QuoteMark ">"', 'CodeBlock " - a"']);
  });
});
