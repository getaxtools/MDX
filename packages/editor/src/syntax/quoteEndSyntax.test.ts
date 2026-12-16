import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { markdownSyntax } from './markdownSyntax';

const PARSE_TIMEOUT_MS = 5000;
const BLOCK_NODES = new Set(['Blockquote', 'BulletList', 'OrderedList', 'Paragraph']);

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

function quotesOf(doc: string): string[] {
  return blocksOf(doc)
    .filter((block) => block.name === 'Blockquote')
    .map((block) => block.text);
}

describe('where a quote ends in the editor syntax tree', () => {
  it('an ordered list not starting at one ends a quote on a line without its marker, as in the preview', () => {
    expect(blocksOf('> a\n11. b')).toEqual([
      { name: 'Blockquote', text: '> a' },
      { name: 'Paragraph', text: 'a' },
      { name: 'OrderedList', text: '11. b' },
      { name: 'Paragraph', text: 'b' },
    ]);
  });

  it('an empty list item ends a quote on a line without its marker, as in the preview', () => {
    expect(blocksOf('> a\n-')).toEqual([
      { name: 'Blockquote', text: '> a' },
      { name: 'Paragraph', text: 'a' },
      { name: 'BulletList', text: '-' },
    ]);
  });

  it('a list line ends only the inner quote it does not continue', () => {
    expect(blocksOf('> > a\n> 2. b')).toEqual([
      { name: 'Blockquote', text: '> > a\n> 2. b' },
      { name: 'Blockquote', text: '> a' },
      { name: 'Paragraph', text: 'a' },
      { name: 'OrderedList', text: '2. b' },
      { name: 'Paragraph', text: 'b' },
    ]);
  });

  it('an ordered list not starting at one still continues a paragraph inside the quote', () => {
    expect(blocksOf('> a\n> 11. b')).toEqual([
      { name: 'Blockquote', text: '> a\n> 11. b' },
      { name: 'Paragraph', text: 'a\n> 11. b' },
    ]);
  });

  it('other text on a line without the marker still continues the quote', () => {
    expect(blocksOf('> a\nb')).toEqual([
      { name: 'Blockquote', text: '> a\nb' },
      { name: 'Paragraph', text: 'a\nb' },
    ]);
  });

  it('an html block ends a quote on a line without its marker, as in the preview', () => {
    expect(quotesOf('> a\n<!doctype html>')).toEqual(['> a']);
  });

  it('a backtick run with a backtick after it does not end a quote, as in the preview', () => {
    expect(quotesOf('> Use\n```npm i``` to install')).toEqual(['> Use\n```npm i``` to install']);
  });
});
