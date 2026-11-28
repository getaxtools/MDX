import { escapeAltText } from '@mdx/core';
import { createMarkdownRenderer } from '@mdx/renderer';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const RUNS = 300;
/** Hundreds of renders take a while, especially with coverage measurement on. */
const PROPERTY_TIMEOUT_MS = 60_000;
const PICTURE_ADDRESS = 'assets/p.png';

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

const markdownRenderer = createMarkdownRenderer({
  window,
  notes: { resolveWikiLink: (target) => `${target}.md`, unresolvedDescription: 'no note yet' },
});

function picturesOf(markdown: string): HTMLImageElement[] {
  const article = document.createElement('article');
  article.innerHTML = markdownRenderer.render(markdown).html;
  return [...article.querySelectorAll('img')];
}

function renderedAltOf(altText: string): string[] {
  return picturesOf(`see ![${escapeAltText(altText)}](${PICTURE_ADDRESS}) end`).map((picture) => picture.alt);
}

describe('picture alt round trip', () => {
  it.each(ALT_FRAGMENTS)('an alt of %s reads back as written in a single picture', (altText) => {
    expect(renderedAltOf(altText)).toEqual([altText]);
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
    'any mix of hostile pieces, apart or side by side, reads back as written in a single picture',
    () => {
      const piece = fc.oneof(fc.constantFrom(...ALT_FRAGMENTS), fc.string({ maxLength: 4 }));
      const altText = fc
        .array(fc.tuple(fc.constantFrom('', ' '), piece), { maxLength: 6 })
        .map((spacedPieces) => spacedPieces.flat().join('').trim());

      fc.assert(
        fc.property(altText, (alt) => {
          expect(renderedAltOf(alt)).toEqual([alt]);
        }),
        { numRuns: RUNS },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});
