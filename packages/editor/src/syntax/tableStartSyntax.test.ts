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
