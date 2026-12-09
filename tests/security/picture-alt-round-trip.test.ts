import { escapeAltText, imageMarkdown, pastedImageName, withoutBackticks } from '@mdx/core';
import { createMarkdownRenderer } from '@mdx/renderer';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { remotePictureMarkdown } from '../../packages/editor/src/attachments/pictureInsertion';

const RUNS = 300;
/** Hundreds of renders take a while, especially with coverage measurement on. */
const PROPERTY_TIMEOUT_MS = 60_000;
const PICTURE_ADDRESS = 'assets/p.png';
const OPEN_CODE_SPAN = 'see `open';
/** The sanitizer drops an attribute whose text could end a comment or CDATA section, or close a raw-text element. */
const SANITIZER_REFUSED_ATTRIBUTE_TEXT =
  /((--!?|])>)|<\/(style|script|title|xmp|textarea|noscript|iframe|noembed|noframes)/i;

/** Pieces of Markdown, HTML and the app's own syntax that could end a label early or mark it up. */
const ALT_FRAGMENTS = [
  '<img src=x onerror=alert(1)>',
  '<https://example.com>',
  'https://example.com/a_b?x=1&y=2',
  'www.example.com',
  'a@example.com',
  '[[Note]]',
  '[^1]',
  '^[x]',
  '$x$',
  '$$y$$',
  '`code`',
  '&amp;',
  '&#65;',
  ':smile:',
  '#tag',
  '*a*',
  '_b_',
  '~c~',
  '~~d~~',
  '^e^',
  '==f==',
  '++g++',
  '](javascript:alert(1))',
  '\\',
  '|',
  '[',
  ']',
];

/** Pieces the sanitizer would refuse in an attribute, so the alt has to break them up to keep them. */
const SANITIZER_REFUSED_FRAGMENTS = ['-->', '--!>', ']]>', '</style>', '</SCRIPT>'];

const markdownRenderer = createMarkdownRenderer({
  window,
  notes: { resolveWikiLink: (target) => `${target}.md`, unresolvedDescription: 'no note yet' },
});

function articleOf(markdown: string): HTMLElement {
  const article = document.createElement('article');
  article.innerHTML = markdownRenderer.render(markdown).html;
  return article;
}

function picturesOf(markdown: string): HTMLImageElement[] {
  return [...articleOf(markdown).querySelectorAll('img')];
}

function hostileAltText(): fc.Arbitrary<string> {
  const piece = fc.oneof(
    fc.constantFrom(...ALT_FRAGMENTS, ...SANITIZER_REFUSED_FRAGMENTS),
    fc.string({ maxLength: 4 }),
  );
  return fc
    .array(fc.tuple(fc.constantFrom('', ' '), piece), { maxLength: 6 })
    .map((spacedPieces) => spacedPieces.flat().join('').trim());
}

function renderedLineOf(altText: string, textBefore = 'see'): { alts: string[]; textAround: string } {
  const article = articleOf(`${textBefore} ![${escapeAltText(altText)}](${PICTURE_ADDRESS}) end`);
  const alts = [...article.querySelectorAll('img')].map((picture) => picture.alt);
  return { alts, textAround: article.textContent.trim() };
}

function expectReadsBackAsWritten(altText: string, rendered: { alts: string[]; textAround: string }): void {
  const writtenAlt = withoutBackticks(altText);
  const [renderedAlt = ''] = rendered.alts;

  expect(rendered.alts).toHaveLength(1);
  expect(SANITIZER_REFUSED_ATTRIBUTE_TEXT.test(renderedAlt)).toBe(false);
  expect(renderedAlt.replaceAll(' ', '')).toBe(writtenAlt.replaceAll(' ', ''));
  if (!SANITIZER_REFUSED_ATTRIBUTE_TEXT.test(writtenAlt)) expect(renderedAlt).toBe(writtenAlt);
}

function renderedAltOf(altText: string): string[] {
  return picturesOf(`see ![${escapeAltText(altText)}](${PICTURE_ADDRESS}) end`).map((picture) => picture.alt);
}

describe('picture alt round trip', () => {
  it.each(ALT_FRAGMENTS)(
    'an alt of %s reads back as written, without backticks, in a single picture',
    (altText) => {
      expect(renderedAltOf(altText)).toEqual([withoutBackticks(altText)]);
    },
  );

  it('an alt the sanitizer would refuse as attribute text keeps a single picture with its alt broken up by a space', () => {
    expect(renderedLineOf('x]>y')).toEqual({ alts: ['x] >y'], textAround: 'see  end' });
    expect(renderedLineOf('a-->b')).toEqual({ alts: ['a-- >b'], textAround: 'see  end' });
    expect(renderedLineOf('a</style>b')).toEqual({ alts: ['a< /style>b'], textAround: 'see  end' });
  });

  it('a web address in a pasted alt reads back without backslashes', () => {
    expect(renderedAltOf('see https://example.com/a_b*c=d here')).toEqual([
      'see https://example.com/a_b*c=d here',
    ]);
  });

  it('a pasted alt with a pipe keeps a table row to its own cells', () => {
    const table = `| a | b |\n| - | - |\n| ![${escapeAltText('left | right')}](${PICTURE_ADDRESS}) | z |`;

    expect(picturesOf(table).map((picture) => picture.alt)).toEqual(['left | right']);
  });

  it(
    'any mix of hostile pieces, apart or side by side, reads back as written, without backticks, in a single picture',
    () => {
      fc.assert(
        fc.property(hostileAltText(), (alt) => {
          const rendered = renderedLineOf(alt);

          expectReadsBackAsWritten(alt, rendered);
          expect(rendered.textAround).toBe('see  end');
          expect(withoutBackticks(alt).replaceAll(' ', '')).toBe(alt.replaceAll(/[ `]/g, ''));
        }),
        { numRuns: RUNS },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    'any mix of hostile pieces reads back as written, without backticks, in a single picture after a code span opened before it',
    () => {
      fc.assert(
        fc.property(hostileAltText(), (alt) => {
          const rendered = renderedLineOf(alt, OPEN_CODE_SPAN);

          expectReadsBackAsWritten(alt, rendered);
          expect(rendered.textAround).toBe('see `open  end');
        }),
        { numRuns: RUNS },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it('a pasted web picture with backticks in its alt stays one picture after a code span opened before the caret', () => {
    const html = '<img src="https://example.com/a`b.png" alt="run `npm test` now">';
    const link = remotePictureMarkdown(html, (markup) =>
      new DOMParser().parseFromString(markup, 'text/html'),
    );

    expect(picturesOf(`${OPEN_CODE_SPAN} ${link ?? ''} end`).map((picture) => picture.alt)).toEqual([
      'run npm test now',
    ]);
  });

  it('a picture file named with backticks stays one picture on the line after a code span opened in the paragraph', () => {
    expect(
      picturesOf(`${OPEN_CODE_SPAN}
${imageMarkdown('assets/run `x`.png')} end`).map((picture) => picture.alt),
    ).toEqual(['run x']);
  });

  it('a pasted picture named after a document with a backtick stays one picture after a code span opened before the caret', () => {
    const pictureName = pastedImageName('notes `draft.md', new Date(2026, 0, 2, 3, 4, 5));

    expect(
      picturesOf(`${OPEN_CODE_SPAN} ${imageMarkdown(`assets/${pictureName}`)} end`).map(
        (picture) => picture.alt,
      ),
    ).toEqual(['notes draft 2026 01 02 03 04 05']);
  });
});
