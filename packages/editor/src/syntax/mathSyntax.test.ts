import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { createMarkdownRenderer } from '@mdx/renderer';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { documentFixtures } from '../byte-exact/documentFixtures';
import { openDocumentBytes } from '../byte-exact/documentBytes';
import { markdownSyntax } from './markdownSyntax';

type MathKind = 'inline' | 'displayInLine' | 'displayBlock';

interface FoundMath {
  readonly kind: MathKind;
  readonly source: string;
}

const PARSE_TIMEOUT_MS = 5000;
/** The property parses and renders a hundred documents, which takes longer than one test usually may on a busy machine. */
const PROPERTY_TEST_TIMEOUT_MS = 30_000;
const MATH_NODES = new Set(['InlineMath', 'DisplayMath']);
/** Searching again from every line took seconds or more on such a document; one pass per quote level takes milliseconds. */
const UNCLOSED_MATH_PARSE_BUDGET_MS = 2000;
/** A list item opening further into its line than one read of the document holds. */
const LONG_LIST_PREFIX = '> ' + '123456789. '.repeat(24);

/** The editor holds every line break as `
`, so positions in the tree are positions in its text. */
function parsedDocumentOf(doc: string) {
  const state = EditorState.create({ doc, extensions: [markdownSyntax()] });
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_TIMEOUT_MS);
  if (!tree) throw new Error('The syntax tree did not finish');
  return { tree, textBetween: (from: number, to: number) => state.sliceDoc(from, to) };
}

function nodesNamed(doc: string, names: ReadonlySet<string>): { name: string; text: string }[] {
  const nodes: { name: string; text: string }[] = [];
  const { tree, textBetween } = parsedDocumentOf(doc);
  tree.iterate({
    enter: (node) => {
      if (names.has(node.name)) nodes.push({ name: node.name, text: textBetween(node.from, node.to) });
    },
  });
  return nodes;
}

function mathTextsOf(doc: string): string[] {
  return nodesNamed(doc, MATH_NODES).map((node) => node.text);
}

/** Math as the editor finds it, compared without whitespace and quote markers, which the preview drops. */
function editorMathOf(doc: string): FoundMath[] {
  const found: FoundMath[] = [];
  const { tree, textBetween } = parsedDocumentOf(doc);
  tree.iterate({
    enter: (node) => {
      if (!MATH_NODES.has(node.name)) return;
      const marks = node.node.getChildren('MathMark');
      const opening = marks[0];
      const closing = marks.at(-1);
      if (!opening || !closing) return;
      const isDisplayInLine = opening.to - opening.from === 2;
      found.push({
        kind: mathKind({ isBlock: node.name === 'DisplayMath', isDisplay: isDisplayInLine }),
        source: comparable(textBetween(opening.to, closing.from)),
      });
    },
  });
  return sorted(found);
}

const previewRenderer = createMarkdownRenderer({ window });

function previewMathOf(doc: string): FoundMath[] {
  const page = new DOMParser().parseFromString(previewRenderer.render(doc).html, 'text/html');
  const placeholders = [...page.querySelectorAll('.mdx-math-inline, .mdx-math-display')];
  return sorted(
    placeholders.map((placeholder) => ({
      kind: mathKind({
        isBlock: placeholder.tagName === 'DIV',
        isDisplay: placeholder.classList.contains('mdx-math-display'),
      }),
      source: comparable(placeholder.textContent),
    })),
  );
}

function mathKind({ isBlock, isDisplay }: { isBlock: boolean; isDisplay: boolean }): MathKind {
  if (isBlock) return 'displayBlock';
  return isDisplay ? 'displayInLine' : 'inline';
}

function comparable(source: string): string {
  return source.replace(/[\s>]/g, '');
}

function sorted(found: FoundMath[]): FoundMath[] {
  return found.toSorted((a, b) => `${a.kind} ${a.source}`.localeCompare(`${b.kind} ${b.source}`));
}

describe('math in the editor syntax tree', () => {
  it('finds inline math between single dollars', () => {
    expect(mathTextsOf('The area is $\\pi r^2$.')).toEqual(['$\\pi r^2$']);
  });

  it('dollar amounts are not math', () => {
    expect(mathTextsOf('It costs $5 and $10, or $ 3 $ with spaces.')).toEqual([]);
  });

  it('escaped dollar is not math', () => {
    expect(mathTextsOf('Pay \\$x$ now')).toEqual([]);
    expect(mathTextsOf('Keep $x\\$ open')).toEqual([]);
    expect(mathTextsOf('Here $a\\$b$ is math')).toEqual(['$a\\$b$']);
  });

  it('a closing dollar before a digit is not math', () => {
    expect(mathTextsOf('Between $x$5 and more')).toEqual([]);
  });

  it('display math spans lines', () => {
    const doc = 'Text\n\n$$\n\\int_0^1 x\\,dx\n$$\n\nAfter';

    expect(nodesNamed(doc, MATH_NODES)).toEqual([{ name: 'DisplayMath', text: '$$\n\\int_0^1 x\\,dx\n$$' }]);
  });

  it('display math interrupts a paragraph, like the preview', () => {
    expect(nodesNamed('Text\n$$\nx\n$$', MATH_NODES)).toEqual([{ name: 'DisplayMath', text: '$$\nx\n$$' }]);
  });

  it('two dollars with no closing line are text', () => {
    expect(mathTextsOf('Text\n\n$$\nx = 1\n\nAfter')).toEqual([]);
  });

  it('two dollars inside a line are display math in that line', () => {
    expect(nodesNamed('So $$x^2$$ here', MATH_NODES)).toEqual([{ name: 'InlineMath', text: '$$x^2$$' }]);
  });

  it('dollars in inline code are code', () => {
    const doc = 'Type `$x$` or `a $b$ c`.';

    expect(mathTextsOf(doc)).toEqual([]);
    expect(nodesNamed(doc, new Set(['InlineCode']))).toHaveLength(2);
  });

  it('display math inside a quote keeps the quote markers', () => {
    const doc = '> $$\n> x\n> $$\n';

    expect(nodesNamed(doc, new Set(['DisplayMath', 'QuoteMark'])).map((node) => node.name)).toEqual([
      'QuoteMark',
      'DisplayMath',
      'QuoteMark',
      'QuoteMark',
    ]);
  });

  it('display math in a quote closes only inside the quote', () => {
    expect(mathTextsOf('> $$\n> x\n\nAfter $$\n')).toEqual([]);
  });

  it('a quote line without its marker still closes display math, as in the preview', () => {
    expect(mathTextsOf('> $$\n> x\n$$\n')).toEqual(['$$\n> x\n$$']);
  });
});

describe('front matter in the editor syntax tree', () => {
  const FRONT_MATTER = new Set(['FrontMatter']);

  it('front matter only at the first line', () => {
    expect(nodesNamed('---\ntitle: Guide\n---\n\nText', FRONT_MATTER)).toEqual([
      { name: 'FrontMatter', text: '---\ntitle: Guide\n---' },
    ]);
    expect(nodesNamed('Intro\n\n---\ntitle: Guide\n---\n', FRONT_MATTER)).toEqual([]);
    expect(nodesNamed(' ---\ntitle: Guide\n---\n', FRONT_MATTER)).toEqual([]);
  });

  it('front matter closes with the fences the preview accepts', () => {
    expect(nodesNamed('---\ntitle: A\n...\nText', FRONT_MATTER)).toHaveLength(1);
    expect(nodesNamed('+++\ntitle = "A"\n+++\nText', FRONT_MATTER)).toHaveLength(1);
    expect(nodesNamed('+++\ntitle = "A"\n---\nText', FRONT_MATTER)).toEqual([]);
  });

  it('an opening fence without a closing one is not front matter', () => {
    expect(nodesNamed('---\ntitle: Guide\n\nText', FRONT_MATTER)).toEqual([]);
  });
});

describe('the editor and the preview', () => {
  it('the editor and the preview find the same math ranges in every document fixture', () => {
    const fixtures = documentFixtures();
    expect(fixtures.length).toBeGreaterThan(0);

    for (const fixture of fixtures) {
      const { text } = openDocumentBytes(fixture.bytes);

      expect(editorMathOf(text), fixture.name).toEqual(previewMathOf(text));
    }
  });

  it.each([
    ['a list line', '> |---|\n  $$\n- $$'],
    ['a heading line', '> a\n$$\n# $$'],
    ['a line of its own', '> a\n$$\nx\n$$'],
    ['a heading line of the outer quote', '> > a\n> $$\n> # $$'],
  ])('display math opened on a quote line without its marker closes on %s, as in the preview', (_, doc) => {
    expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
  });

  it.each([
    ['an ordered list not starting at one', '>   $$\n11. $$\n'],
    ['an empty bullet in a nested quote', '> > $$\n> - \nx $$'],
    ['an empty ordered item in a nested quote', '> > $$\n> 1. \n> x $$'],
  ])(
    'a quote ends at %s on a line without its marker, so math cannot span it, as in the preview',
    (_, doc) => {
      expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
    },
  );

  it.each([
    ['an empty line of a nested quote', '> $$\n> > \n$$'],
    ['a nested quote line with only its marker', '> $$\n> >\n$$'],
    ['an empty line of a deeper nested quote', '> > $$\n> > >\n> $$'],
  ])('display math in a quote closes on a line without its marker after %s, as in the preview', (_, doc) => {
    expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
  });

  it.each([
    ['a bullet', '- > $$\n> $$'],
    ['a bullet, under two quotes', '- > > $$\n> $$'],
    ['a bullet inside a quote', '> - > $$\n> > $$'],
    ['an ordered item', '1. > $$\n > $$'],
    ['a bullet, with no space after the marker', '- > $$\n >$$'],
    ['a bullet, by one column', '- > > $$\n > > $$'],
    ['a bullet with wider text', '-  > $$\n > $$'],
    ['a bullet, after a line that continues the quote', '- > $$\n> x\n  > $$'],
    ['a bullet, after an empty quote line', '- > $$\n  >\n> $$'],
    ['a nested bullet', '- - > $$\n  > $$'],
    ['a bullet in a quote in a bullet', '- > - > $$\n  > > $$'],
    ['an ordered item with a two-digit number', '10. > $$\n   > $$'],
    ['an indented bullet', '  - > $$\n  > $$'],
    ['a bullet, for math opened further down', '- > a\n  > $$\n> $$'],
    ['a bullet, for math opened on a lazy line', '- > > $$ a\n  > $$ b\n> x $$'],
    ['a bullet, for math a lazy line opens', '- > > $$\n  > $$\n> $$'],
    ['a bullet, for math a lazy line opens before an empty quote line', '- > > $$\n  > $$\n  >\n  > $$'],
    ['a bullet in a quote in a bullet, for math a lazy line opens', '- > - > $$\n  > $$\n  > > $$'],
    ['a bullet in a quote, opened after a tab', '> a\n>\t- > $$\n>\t> $$'],
    ['an ordered item in a quote, opened after a tab and a space', '> a\n>\t 1. > $$\n>\t  > $$'],
    ['a bullet in a third quote, opened after a tab', '>>>\t- > $$\n>>>   > $$'],
    ['a nested bullet in a third quote, opened after a tab', '>>>\t- - > $$\n> > >     >\t$$'],
    ['a bullet in a third quote, opened after a tab further down', '> a\n>>>\t- > $$\n> > >\t> $$'],
    ['an ordered item after tabs in two quotes', '> a\n>>\t>\t1. > $$\n> >>\t  > $$'],
    [
      'a bullet after a long run of ordered items',
      `${LONG_LIST_PREFIX}- > $$\n>${' '.repeat(LONG_LIST_PREFIX.length)}> $$`,
    ],
  ])(
    'a quote marker left of the text of %s ends the quote, so math cannot span it, as in the preview',
    (_, doc) => {
      expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
    },
  );

  it.each([
    ['a bullet', '- > $$\n  > $$'],
    ['a bullet, after a lazy line', '- > $$\nx\n  > $$'],
    ['a bullet, with a tab', '- > $$\n\t> $$'],
    ['an ordered item', '1. > $$\n   > $$'],
    ['a nested bullet', '- - > $$\n    > $$'],
    ['a bullet in a quote in a bullet', '- > - > $$\n  >   > $$'],
    ['an ordered item with a two-digit number', '10. > $$\n    > $$'],
    ['an indented bullet', '  - > $$\n    > $$'],
    ['a bullet inside a quote, with a tab after its marker', '> - > $$\n>\t> $$'],
    ['a bullet inside a quote, with a tab and a space after its marker', '> - > $$\n>\t > $$'],
    ['a bullet inside a quote, with tabs after both markers', '>* >  $$\n>\t>\t$$x$$'],
    ['a bullet in a quote opened with a tab', '>\t- > $$\n>\t  > $$'],
    ['an ordered item in a quote opened with a tab', '>\t1. > $$\n>\t   > $$'],
    ['a nested bullet in a quote opened with a tab', '>\t- - > $$\n>       > $$'],
    ['a bullet in an indented quote opened with a tab', ' >\t- > $$\n>    > $$'],
    ['a bullet in a third quote opened with a tab', '>>>\t- > $$\n>>>    > $$'],
    [
      'a bullet after a long run of ordered items',
      `${LONG_LIST_PREFIX}- > $$\n>${' '.repeat(LONG_LIST_PREFIX.length + 1)}> $$`,
    ],
  ])(
    'display math in a quote in %s closes on a marker in line with its text, as in the preview',
    (_, doc) => {
      expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
    },
  );

  it('a lazy line opening display math continues the quote when the math would close only outside it, as in the preview', () => {
    const doc = '> > $$\n> $$\n- $$';

    expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
  });

  it.each([
    ['a quote', '> $$\n$$\n- $$'],
    ['a quote in a bullet', '- > $$\n  $$\n- $$'],
    ['a quote followed by one-line math', '> $$\n$$\n$$x$$'],
  ])(
    'a lazy line opening display math in %s leaves the quote when the math closes outside it, as in the preview',
    (_, doc) => {
      expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
    },
  );

  it.each([
    ['four columns in but one past its text', '1. > $$\n    $$x$$'],
    ['six columns in but three past its text', '1. > $$\n      $$x$$'],
    ['four columns in but one past its text with a list', '-  > $$\n    10. $$'],
    ['in line with its text after a tab', '1. > $$\n\t $$x$$'],
  ])(
    'a lazy line of a quote in a list item %s measures its blocks from the item text, as in the preview',
    (_, doc) => {
      expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
    },
  );

  it.each([
    ['four columns past the item text', '1. > $$\n       $$x$$'],
    ['in line with the item text', '- > $$\n  $$x$$'],
    ['left of the item text', '1. > $$\n  $$x$$'],
  ])('a lazy line of a quote in a list item %s keeps its place, as in the preview', (_, doc) => {
    expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
  });

  it.each([
    ['four columns in', '10.  > $$\n    - x$$'],
    ['after a tab', '  10. >\t$$\n\t-  -$$\n->\tx'],
  ])(
    'a list marker %s but left of the item text continues the quote in the item, as in the preview',
    (_, doc) => {
      expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
    },
  );

  it.each([
    ['an ordered item', '1. - > $$\n    - x$$'],
    ['a wide ordered item', '10. - > $$\n    - x$$'],
    ['a bullet item with a wide gap', '- a\n  -   > $$\n    - x$$'],
  ])(
    'a list marker under %s fewer than four columns past the text of the item holding the list ends the quote, as in the preview',
    (_, doc) => {
      expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
    },
  );

  it.each([
    ['two spaces', '> > $$\n>\t  $$x$$'],
    ['one space', '> > $$\n>\t $$x$$'],
    ['a quote marker', '-  > $$\n>\t>$$ x\n>\t\t$$x$$\n >\t1. x'],
  ])(
    'a lazy line with a tab and %s after the outer marker measures its indent as the preview does',
    (_, doc) => {
      expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
    },
  );

  it('display math in a quote closes on a backtick run that is not a fence, as in the preview', () => {
    const doc = '> $$\n```x`$$';

    expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
  });

  it('nested quotes full of display math that never closes parse quickly, finding the math the preview finds', () => {
    const lazyOpenings = ['> > > $$a', '> > $$b', '> $$c', '$$d'];
    const doc = ['> > > > $$', ...Array.from({ length: 100 }, () => lazyOpenings).flat()].join('\n');

    const startedAt = performance.now();
    const found = editorMathOf(doc);
    const elapsedMs = performance.now() - startedAt;

    expect(elapsedMs).toBeLessThan(UNCLOSED_MATH_PARSE_BUDGET_MS);
    expect(found).toEqual(previewMathOf(doc));
  });

  it(
    'the editor and the preview find the same math ranges in generated documents',
    { timeout: PROPERTY_TEST_TIMEOUT_MS },
    () => {
      const piece = fc.constantFrom(
        ...[
          '$',
          '$$',
          '$$\n',
          '  $$\n',
          '\\',
          '\\$',
          'x',
          '1',
          ' ',
          '\t',
          '\n',
          '\n\n',
          '`',
          '\n```\n',
          '{',
          '}',
        ],
        ...[
          '> ',
          '- ',
          '1. ',
          '# ',
          '    ',
          '---\n',
          '| a |',
          '|---|\n',
          '[a](b)',
          '*',
          '_',
          '<b>',
          '~~',
          '==',
        ],
      );

      fc.assert(
        fc.property(fc.array(piece, { maxLength: 40 }), (pieces) => {
          const doc = pieces.join('');

          expect(editorMathOf(doc)).toEqual(previewMathOf(doc));
        }),
      );
    },
  );
});
