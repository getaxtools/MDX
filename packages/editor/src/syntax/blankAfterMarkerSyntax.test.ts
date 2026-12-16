import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { markdownSyntax } from './markdownSyntax';

const PARSE_TIMEOUT_MS = 5000;
const NODES = new Set(['Blockquote', 'BulletList', 'OrderedList', 'ListItem', 'Paragraph', 'CodeBlock']);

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

describe('a marker followed only by blanks', () => {
  it('a bullet followed by five spaces is an empty item, as in the preview', () => {
    expect(nodesOf('-     ')).toEqual(['BulletList "-     "', 'ListItem "-     "']);
  });

  it('a bullet followed by two tabs is an empty item, as in the preview', () => {
    expect(nodesOf('- \t\t')).toEqual(['BulletList "- \\t\\t"', 'ListItem "- \\t\\t"']);
  });

  it('an empty ordered item leaves the next line outside the list, as in the preview', () => {
    expect(nodesOf('1.     \n  b')).toEqual(['OrderedList "1.     "', 'ListItem "1.     "', 'Paragraph "b"']);
  });

  it('an empty bullet item holds the indented line after it, as in the preview', () => {
    expect(nodesOf('-     \n  b')).toEqual([
      'BulletList "-     \\n  b"',
      'ListItem "-     \\n  b"',
      'Paragraph "b"',
    ]);
  });

  it('an empty second item is empty, as in the preview', () => {
    expect(nodesOf('- a\n-     ')).toEqual([
      'BulletList "- a\\n-     "',
      'ListItem "- a"',
      'Paragraph "a"',
      'ListItem "-     "',
    ]);
  });

  it('an empty item in a list item is empty, as in the preview', () => {
    expect(nodesOf('- -     ')).toEqual([
      'BulletList "- -     "',
      'ListItem "- -     "',
      'BulletList "-     "',
      'ListItem "-     "',
    ]);
  });

  it('a quote marker followed only by blanks is read as before, so the code block it opens holds the next line', () => {
    expect(nodesOf('>     \n>\t  a')).toEqual(['Blockquote ">     \\n>\\t  a"', 'CodeBlock "\\n>\\t  a"']);
  });

  it('an empty item in a quote is read as before, so the code block it opens holds the next line', () => {
    expect(nodesOf('> -     \n>\t    a')).toEqual([
      'Blockquote "> -     \\n>\\t    a"',
      'BulletList "-     \\n>\\t    a"',
      'ListItem "-     \\n>\\t    a"',
      'CodeBlock "\\n>\\t    a"',
    ]);
  });

  it('text five spaces after a bullet stays a code block', () => {
    expect(nodesOf('-     a')).toEqual(['BulletList "-     a"', 'ListItem "-     a"', 'CodeBlock "a"']);
  });

  it('a line indented past an empty item is a code block holding only that line, as in the preview', () => {
    expect(nodesOf('-     \n      b')).toEqual([
      'BulletList "-     \\n      b"',
      'ListItem "-     \\n      b"',
      'CodeBlock "b"',
    ]);
  });

  it('a quote line holding a tab and blanks is read as before, so the code block it opens holds the next line', () => {
    expect(nodesOf('>\t  \n>\t  a b')).toEqual([
      'Blockquote ">\\t  \\n>\\t  a b"',
      'CodeBlock "\\n>\\t  a b"',
    ]);
  });
});
