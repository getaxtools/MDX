import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { markdownSyntax } from './markdownSyntax';

const PARSE_TIMEOUT_MS = 5000;
const BLOCK_NODES = new Set(['Blockquote', 'BulletList', 'OrderedList', 'Paragraph', 'Table']);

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

describe('where a table starts in the editor syntax tree', () => {
  it('a delimiter row without the quote marker does not start a table, as in the preview', () => {
    expect(blocksOf('> | a |\n| - |')).toEqual([
      { name: 'Blockquote', text: '> | a |\n| - |' },
      { name: 'Paragraph', text: '| a |\n| - |' },
    ]);
  });

  it('the rows after a delimiter row without the quote marker stay in the paragraph, as in the preview', () => {
    expect(blocksOf('> | a |\n| - |\n| b |')).toEqual([
      { name: 'Blockquote', text: '> | a |\n| - |\n| b |' },
      { name: 'Paragraph', text: '| a |\n| - |\n| b |' },
    ]);
  });

  it('a delimiter row after more lazy lines with pipes does not start a table, as in the preview', () => {
    expect(blocksOf('> | a |\n| b |\n| c |\n| - |')).toEqual([
      { name: 'Blockquote', text: '> | a |\n| b |\n| c |\n| - |' },
      { name: 'Paragraph', text: '| a |\n| b |\n| c |\n| - |' },
    ]);
  });

  it('a delimiter row outdented from its list item does not start a table, as in the preview', () => {
    expect(blocksOf('1. | a |\n| - |')).toEqual([
      { name: 'OrderedList', text: '1. | a |\n| - |' },
      { name: 'Paragraph', text: '| a |\n| - |' },
    ]);
  });

  it('a delimiter row that continues only the outer quote does not start a table, as in the preview', () => {
    expect(blocksOf('> > | a |\n> | - |')).toEqual([
      { name: 'Blockquote', text: '> > | a |\n> | - |' },
      { name: 'Blockquote', text: '> | a |\n> | - |' },
      { name: 'Paragraph', text: '| a |\n> | - |' },
    ]);
  });

  it('a delimiter row with the quote marker still starts a table', () => {
    expect(blocksOf('> | a |\n> | - |')).toEqual([
      { name: 'Blockquote', text: '> | a |\n> | - |' },
      { name: 'Table', text: '| a |\n> | - |' },
    ]);
  });

  it('a delimiter row indented as its list item still starts a table', () => {
    expect(blocksOf('- | a |\n  | - |')).toEqual([
      { name: 'BulletList', text: '- | a |\n  | - |' },
      { name: 'Table', text: '| a |\n  | - |' },
    ]);
  });
});

describe('where a table starts inside a paragraph whose first line has pipes', () => {
  it('a table under a line with pipes that is no header starts on its own header row, as in the preview', () => {
    expect(blocksOf('a | b\n| c |\n|---|')).toEqual([
      { name: 'Paragraph', text: 'a | b' },
      { name: 'Table', text: '| c |\n|---|' },
    ]);
  });

  it('a table further down the paragraph starts on its own header row, as in the preview', () => {
    expect(blocksOf('a | b\nc\n| d |\n|---|')).toEqual([
      { name: 'Paragraph', text: 'a | b\nc' },
      { name: 'Table', text: '| d |\n|---|' },
    ]);
  });

  it('a delimiter row that does not fit the first line starts a table with the row above it, as in the preview', () => {
    expect(blocksOf('| a | b\n|---|\n|---|')).toEqual([
      { name: 'Paragraph', text: '| a | b' },
      { name: 'Table', text: '|---|\n|---|' },
    ]);
  });

  it('a delimiter row that fits the first line still makes the first line the header', () => {
    expect(blocksOf('| a |\n|---|\n|---|')).toEqual([{ name: 'Table', text: '| a |\n|---|\n|---|' }]);
  });

  it('a table inside a quote starts on its own header row, as in the preview', () => {
    expect(blocksOf('> a | b\n> | c |\n> |---|')).toEqual([
      { name: 'Blockquote', text: '> a | b\n> | c |\n> |---|' },
      { name: 'Paragraph', text: 'a | b' },
      { name: 'Table', text: '| c |\n> |---|' },
    ]);
  });

  it('a table after lazy lines of a quote starts on its own header row, as in the preview', () => {
    expect(blocksOf('> | a |\n| - |\n> | b |\n> | - |')).toEqual([
      { name: 'Blockquote', text: '> | a |\n| - |\n> | b |\n> | - |' },
      { name: 'Paragraph', text: '| a |\n| - |' },
      { name: 'Table', text: '| b |\n> | - |' },
    ]);
  });

  it('a table inside a list item starts on its own header row, as in the preview', () => {
    expect(blocksOf('- a | b\n  | c |\n  |---|')).toEqual([
      { name: 'BulletList', text: '- a | b\n  | c |\n  |---|' },
      { name: 'Paragraph', text: 'a | b' },
      { name: 'Table', text: '| c |\n  |---|' },
    ]);
  });

  it('a delimiter row without the quote marker does not split the paragraph, as in the preview', () => {
    expect(blocksOf('> a | b\n> | c |\n|---|')).toEqual([
      { name: 'Blockquote', text: '> a | b\n> | c |\n|---|' },
      { name: 'Paragraph', text: 'a | b\n> | c |\n|---|' },
    ]);
  });

  it('a delimiter row indented four columns does not split the paragraph, as in the preview', () => {
    expect(blocksOf('a | b\n| c |\n    |---|')).toEqual([
      { name: 'Paragraph', text: 'a | b\n| c |\n    |---|' },
    ]);
  });

  it('a delimiter row whose quote marker sits further right still starts a table, as in the preview', () => {
    expect(blocksOf('> a | b\n> | c |\n   > |---|')).toEqual([
      { name: 'Blockquote', text: '> a | b\n> | c |\n   > |---|' },
      { name: 'Paragraph', text: 'a | b' },
      { name: 'Table', text: '| c |\n   > |---|' },
    ]);
  });

  it('a line that opens a quote is no delimiter row and does not split the paragraph, as in the preview', () => {
    expect(blocksOf('a | b\nc | d\n> |---|')).toEqual([
      { name: 'Paragraph', text: 'a | b\nc | d' },
      { name: 'Blockquote', text: '> |---|' },
      { name: 'Paragraph', text: '|---|' },
    ]);
  });

  it('a line that opens a list item is no delimiter row and does not split the paragraph, as in the preview', () => {
    expect(blocksOf('a | b\nc | d\n- | -')).toEqual([
      { name: 'Paragraph', text: 'a | b\nc | d' },
      { name: 'BulletList', text: '- | -' },
      { name: 'Paragraph', text: '| -' },
    ]);
  });

  it('a line that opens a nested quote is no delimiter row and does not split the paragraph, as in the preview', () => {
    expect(blocksOf('> a | b\n> c | d\n> > |---|')).toEqual([
      { name: 'Blockquote', text: '> a | b\n> c | d\n> > |---|' },
      { name: 'Paragraph', text: 'a | b\n> c | d' },
      { name: 'Blockquote', text: '> |---|' },
      { name: 'Paragraph', text: '|---|' },
    ]);
  });

  it('a delimiter row with another number of cells does not split the paragraph, as in the preview', () => {
    expect(blocksOf('a | b\n| c | d |\n|---|')).toEqual([
      { name: 'Paragraph', text: 'a | b\n| c | d |\n|---|' },
    ]);
  });
});
