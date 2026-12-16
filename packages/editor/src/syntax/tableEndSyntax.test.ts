import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { markdownSyntax } from './markdownSyntax';

const PARSE_TIMEOUT_MS = 5000;
const BLOCK_NODES = new Set([
  'Blockquote',
  'BulletList',
  'OrderedList',
  'Paragraph',
  'Table',
  'HorizontalRule',
  'SetextHeading2',
  'CodeBlock',
]);

function blocksOf(doc: string): { name: string; text: string }[] {
  const state = EditorState.create({ doc, extensions: [markdownSyntax()] });
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_TIMEOUT_MS);
  if (!tree) throw new Error('The syntax tree did not finish');
  const blocks: { name: string; text: string }[] = [];
  tree.iterate({
    enter: (node) => {
      if (BLOCK_NODES.has(node.name))
        blocks.push({ name: node.name, text: state.sliceDoc(node.from, node.to) });
    },
  });
  return blocks;
}

describe('where a table ends in the editor syntax tree', () => {
  it('a table in a quote ends at a line without the quote marker, as in the preview', () => {
    expect(blocksOf('> | a |\n> | - |\nc')).toEqual([
      { name: 'Blockquote', text: '> | a |\n> | - |' },
      { name: 'Table', text: '| a |\n> | - |' },
      { name: 'Paragraph', text: 'c' },
    ]);
  });

  it('a row without the quote marker is a paragraph after the quote, as in the preview', () => {
    expect(blocksOf('> | a |\n> | - |\n| c |')).toEqual([
      { name: 'Blockquote', text: '> | a |\n> | - |' },
      { name: 'Table', text: '| a |\n> | - |' },
      { name: 'Paragraph', text: '| c |' },
    ]);
  });

  it('a table in a list item ends at a line indented less than the item, as in the preview', () => {
    expect(blocksOf('- | a |\n  | - |\nc')).toEqual([
      { name: 'BulletList', text: '- | a |\n  | - |' },
      { name: 'Table', text: '| a |\n  | - |' },
      { name: 'Paragraph', text: 'c' },
    ]);
  });

  it('a table in an inner quote ends where only the outer quote continues', () => {
    expect(blocksOf('> > | a |\n> > | - |\n> c')).toEqual([
      { name: 'Blockquote', text: '> > | a |\n> > | - |\n> c' },
      { name: 'Blockquote', text: '> | a |\n> > | - |' },
      { name: 'Table', text: '| a |\n> > | - |' },
      { name: 'Paragraph', text: 'c' },
    ]);
  });

  it('a row indented as the list item still continues its table', () => {
    expect(blocksOf('- | a |\n  | - |\n  c')).toEqual([
      { name: 'BulletList', text: '- | a |\n  | - |\n  c' },
      { name: 'Table', text: '| a |\n  | - |\n  c' },
    ]);
  });

  it('an ordered list not starting at one ends a table, as in the preview', () => {
    expect(blocksOf('| a |\n| - |\n11. b')).toEqual([
      { name: 'Table', text: '| a |\n| - |' },
      { name: 'OrderedList', text: '11. b' },
      { name: 'Paragraph', text: 'b' },
    ]);
  });

  it('an empty list item ends a table instead of underlining it as a heading, as in the preview', () => {
    expect(blocksOf('| a |\n| - |\n-')).toEqual([
      { name: 'Table', text: '| a |\n| - |' },
      { name: 'BulletList', text: '-' },
    ]);
  });

  it('a rule of dashes after a table is a rule, as in the preview', () => {
    expect(blocksOf('| a |\n| - |\n---')).toEqual([
      { name: 'Table', text: '| a |\n| - |' },
      { name: 'HorizontalRule', text: '---' },
    ]);
  });

  it('other lines after a table stay its rows', () => {
    expect(blocksOf('| a |\n| - |\nc\nd')).toEqual([{ name: 'Table', text: '| a |\n| - |\nc\nd' }]);
  });

  it('a paragraph that is not a table still continues lazily in a quote', () => {
    expect(blocksOf('> a | b\nc')).toEqual([
      { name: 'Blockquote', text: '> a | b\nc' },
      { name: 'Paragraph', text: 'a | b\nc' },
    ]);
  });
});

describe('a table row indented four columns', () => {
  it('a row indented four columns ends the table and starts a code block, as in the preview', () => {
    expect(blocksOf('| a |\n| - |\n    | b |')).toEqual([
      { name: 'Table', text: '| a |\n| - |' },
      { name: 'CodeBlock', text: '| b |' },
    ]);
  });

  it('a row indented with a tab ends the table and starts a code block, as in the preview', () => {
    expect(blocksOf('| a |\n| - |\n\t| b |')).toEqual([
      { name: 'Table', text: '| a |\n| - |' },
      { name: 'CodeBlock', text: '| b |' },
    ]);
  });

  it('a row indented three columns stays a row of the table', () => {
    expect(blocksOf('| a |\n| - |\n   | b |')).toEqual([{ name: 'Table', text: '| a |\n| - |\n   | b |' }]);
  });

  it('the lines after the code block are no rows of the table, as in the preview', () => {
    expect(blocksOf('| a |\n| - |\n    | b |\n| c |')).toEqual([
      { name: 'Table', text: '| a |\n| - |' },
      { name: 'CodeBlock', text: '| b |' },
      { name: 'Paragraph', text: '| c |' },
    ]);
  });

  it('a row indented four columns inside a quote ends the table, as in the preview', () => {
    expect(blocksOf('> | a |\n> | - |\n>     | b |')).toEqual([
      { name: 'Blockquote', text: '> | a |\n> | - |\n>     | b |' },
      { name: 'Table', text: '| a |\n> | - |' },
      { name: 'CodeBlock', text: '| b |' },
    ]);
  });

  it('a row indented four columns outside the quote ends the table and the quote, as in the preview', () => {
    expect(blocksOf('> | a |\n> | - |\n    | b |')).toEqual([
      { name: 'Blockquote', text: '> | a |\n> | - |' },
      { name: 'Table', text: '| a |\n> | - |' },
      { name: 'CodeBlock', text: '| b |' },
    ]);
  });

  it('a row indented four columns past its list item text ends the table, as in the preview', () => {
    expect(blocksOf('- | a |\n  | - |\n      | b |')).toEqual([
      { name: 'BulletList', text: '- | a |\n  | - |\n      | b |' },
      { name: 'Table', text: '| a |\n  | - |' },
      { name: 'CodeBlock', text: '| b |' },
    ]);
  });

  it('a row indented four columns but only two past its list item text stays a row of the table', () => {
    expect(blocksOf('- | a |\n  | - |\n    | b |')).toEqual([
      { name: 'BulletList', text: '- | a |\n  | - |\n    | b |' },
      { name: 'Table', text: '| a |\n  | - |\n    | b |' },
    ]);
  });
});
