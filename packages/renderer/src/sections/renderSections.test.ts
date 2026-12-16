import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMarkdownRenderer } from '../createMarkdownRenderer';

const FIXTURE_FOLDERS = ['documents', 'malicious', 'notes-corpus', 'prompt-injection'].map((folder) =>
  join(import.meta.dirname, '..', '..', '..', '..', 'tests', 'fixtures', folder),
);
const SECTION_LENGTHS = [1, 80, 2048];
const PROPERTY_TEST_TIMEOUT_MS = 30_000;

const renderer = createMarkdownRenderer({ window });

function joinedSections(source: string, sectionLength: number, includeSourceLines = true): string {
  return renderer
    .renderSections(source, sectionLength, { includeSourceLines })
    .sections.map((section) => section.html())
    .join('');
}

function fixtureDocuments(): [string, string][] {
  return FIXTURE_FOLDERS.flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.md'))
      .map((file): [string, string] => [file, readFileSync(join(folder, file), 'utf8')]),
  );
}

const blockOf = fc.oneof(
  fc.constantFrom(
    '# Title',
    '## Title',
    'A paragraph with **bold** and a [reference link][ref].',
    '[ref]: https://example.com/reference',
    'A claim.[^a] Another.[^b] Again.[^a]',
    '[^a]: The first note.',
    '[^b]: The second note\n\n    with a second paragraph.',
    '- one\n- two\n\n  still two\n- three',
    '3. three\n4. four',
    '- [ ] open\n- [x] done',
    '| a | b |\n| - | - |\n| 1 | 2 |',
    '```js\nconst a = 1;\n```',
    '> quote\n>\n> more',
    '> [!WARNING]\n> Careful.',
    '<div class="box">',
    '</div>',
    '<details><summary>More</summary>',
    '</details>',
    'Some <b>bold that is never closed.',
    'Some <span>open span',
    'text </span> closed later',
    '$$\nx^2\n$$',
    'Term\n: Definition',
    '---',
    '<!-- a comment -->',
    '<style>p { color: red }</style>',
    '<meta name="robots" content="none">',
    '<script>alert(1)</script>',
    '<table><tr><td>raw cell',
    '</td></tr></table>',
    '<p>raw paragraph',
    'Text with <em>emphasis and </b> a stray close',
    '- item with <i>open italic\n- next item',
    '*[HTML]: Hyper Text Markup Language',
    '<!-- </div></details> -->',
    '<img alt="a > </div>" src="a.png">',
    '<!x </details> >',
    '<div>\n</ </div>',
    '<div class="box"/>',
    '<svg><path d="M0 0h1"/></svg>',
    '<div><textarea></div></textarea>',
    '<plaintext>',
    '<div title="never closed>',
    '| a |\n| - |\n| </details> </b> </div> |',
    '> > > </b> </details>',
    '<frameset>',
  ),
  fc.stringMatching(/^[a-z ]{1,30}$/),
);
const generatedDocument = fc
  .array(blockOf, { minLength: 1, maxLength: 30 })
  .map((blocks) => blocks.join('\n\n'));

describe('renderSections', () => {
  it(
    'joining the sections gives the HTML of the whole render',
    () => {
      fc.assert(
        fc.property(generatedDocument, fc.constantFrom(...SECTION_LENGTHS), (source, sectionLength) => {
          expect(joinedSections(source, sectionLength)).toBe(
            renderer.render(source, { includeSourceLines: true }).html,
          );
        }),
      );
    },
    PROPERTY_TEST_TIMEOUT_MS,
  );

  it.each(fixtureDocuments())(
    'joining the sections of %s gives the HTML of the whole render',
    (_, source) => {
      for (const sectionLength of SECTION_LENGTHS) {
        expect(joinedSections(source, sectionLength)).toBe(
          renderer.render(source, { includeSourceLines: true }).html,
        );
        expect(joinedSections(source, sectionLength, false)).toBe(renderer.render(source).html);
      }
    },
  );

  it('a section never splits a list, a table, a quote or a callout', () => {
    const source = [
      '- one\n- two\n\n  more of two\n- three',
      '| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |',
      '> quote\n>\n> more quote',
      '> [!NOTE]\n> A callout\n>\n> with two paragraphs',
    ].join('\n\n');

    const htmls = renderer.renderSections(source, 1).sections.map((section) => section.html());

    expect(htmls).toHaveLength(4);
    expect(htmls[0]).toMatch(/^<ul>[\s\S]*<\/ul>\s*$/);
    expect(htmls[1]).toMatch(/^<table>[\s\S]*<\/table>\s*$/);
    expect(htmls[2]).toMatch(/^<blockquote>[\s\S]*<\/blockquote>\s*$/);
    expect(htmls[3]).toContain('A callout');
    expect(htmls[3]).toContain('with two paragraphs');
  });

  it('counts every held-back image once the whole document is drawn', () => {
    const source = '![a](https://example.com/a.png)\n\n![b](local.png)\n\n![c](https://example.com/c.png)';

    const { sections, blockedImageCount } = renderer.renderSections(source, 1);
    sections.forEach((section) => section.html());

    expect(blockedImageCount()).toBe(2);
  });

  it('counts as many held-back images as it marks in the drawn sections', () => {
    const source = '![a](https://example.com/a.png)\n\n![b](local.png)\n\n![c](https://example.com/c.png)';

    const { sections, blockedImageCount } = renderer.renderSections(source, 1);
    const drawn = sections.map((section) => section.html()).join('');

    expect(blockedImageCount()).toBe(drawn.split('data-mdx-blocked-src').length - 1);
  });

  it('has not yet counted the images of sections it has not drawn', () => {
    const source = '![a](https://example.com/a.png)\n\n![b](local.png)\n\n![c](https://example.com/c.png)';

    const { blockedImageCount } = renderer.renderSections(source, 1);

    expect(blockedImageCount()).toBeLessThan(2);
  });

  it('keeps blocks inside raw HTML left open in the section that opens it', () => {
    const source = '<div class="box">\n\nInside the box.\n\n</div>\n\nAfter the box.';

    const htmls = renderer.renderSections(source, 1).sections.map((section) => section.html());

    expect(htmls).toHaveLength(2);
    expect(htmls[0]).toContain('Inside the box.');
    expect(htmls[1]).toContain('After the box.');
  });

  it('heading ids do not collide across sections', () => {
    const { sections } = renderer.renderSections('# Notes\n\ntext\n\n# Notes\n\ntext\n\n# Notes', 1);

    expect(sections.flatMap((section) => section.headingIds)).toEqual([
      'mdx-notes',
      'mdx-notes-1',
      'mdx-notes-2',
    ]);
    expect(sections.map((section) => section.html()).join('')).toContain('id="mdx-notes-2"');
  });

  it('a reference link resolves to a definition in another section', () => {
    const { sections } = renderer.renderSections(
      'See [the guide][guide].\n\n# Later\n\n[guide]: ./guide.md',
      1,
    );

    expect(sections[0]?.html()).toContain('href="./guide.md"');
  });

  it('footnote numbers follow the whole document', () => {
    const source = 'First.[^x]\n\nSecond.[^y]\n\nFirst again.[^x]\n\n[^x]: Note x.\n\n[^y]: Note y.';

    const { sections } = renderer.renderSections(source, 1);

    expect(sections.map((section) => section.footnoteIds)).toEqual([
      ['mdx-fnref1'],
      ['mdx-fnref2'],
      ['mdx-fnref1:1'],
      ['mdx-fn1', 'mdx-fn2'],
    ]);
    expect(sections[2]?.html()).toContain('[1:1]');
    expect(sections[3]?.html()).toMatch(/^<hr class="footnotes-sep">/);
  });

  it('gives each section its source lines in the full document, front matter included', () => {
    const source = '---\ntitle: A\n---\n# One\n\ntext\n\n# Two\n';

    const { sections, frontMatter } = renderer.renderSections(source, 1);

    expect(frontMatter).toBe('title: A');
    expect(sections.map((section) => [section.firstLine, section.endLine])).toEqual([
      [3, 5],
      [5, 7],
      [7, 9],
    ]);
  });

  it('sanitizes a section only when its HTML is asked for', () => {
    let sanitized = 0;
    const counting = createMarkdownRenderer({
      window,
      resolveResourceUrl: (url) => {
        sanitized += 1;
        return url;
      },
    });
    const { sections } = counting.renderSections('![a](a.png)\n\n![b](b.png)', 1);

    expect(sanitized).toBe(0);
    sections[1]?.html();
    sections[1]?.html();
    expect(sanitized).toBe(1);
  });

  it('gives the same HTML each time a section is asked for it', () => {
    const { sections } = renderer.renderSections('# One\n\nText.\n\n# Two\n\nMore.', 1);

    const first = sections.map((section) => section.html());
    const second = sections.map((section) => section.html());

    expect(second).toEqual(first);
    expect(second.at(-1)).toContain('More.');
  });

  it('cuts about every section length of source', () => {
    const paragraphs = Array.from(
      { length: 100 },
      (_, index) => `Paragraph ${String(index)} ${'x'.repeat(90)}`,
    );

    const { sections } = renderer.renderSections(paragraphs.join('\n\n'), 1000);

    expect(sections).toHaveLength(10);
  });

  it.each([
    ['details', '<details>\n\n| a |\n| - |\n| </details> |\n\nAfter the table.\n\n</details>\n\nAfter.'],
    ['div', '<div>\n\n| a |\n| - |\n| </div> |\n\nAfter the table.\n\n</div>\n\nAfter.'],
    ['b', '<b>\n\n| a |\n| - |\n| </b> |\n\nStill bold.\n\nAfter.'],
    ['a', '<a href="#x">\n\n| a |\n| - |\n| </a> |\n\nStill a link.\n\nAfter.'],
    ['b behind nested quotes', '<b>\n\n> > > quoted\n\n| a |\n| - |\n| </b> |\n\nStill bold.'],
  ])('an end tag in a table cell does not close %s opened outside the table', (_, source) => {
    expect(joinedSections(source, 1)).toBe(renderer.render(source, { includeSourceLines: true }).html);
    expect(joinedSections(source, 1, false)).toBe(renderer.render(source).html);
  });

  it('keeps a document with a frameset in one section', () => {
    const source = '# One\n\ntext\n\n<frameset>\n\n# Two\n\nmore';

    const { sections } = renderer.renderSections(source, 1);

    expect(sections).toHaveLength(1);
    expect(joinedSections(source, 1)).toBe(renderer.render(source, { includeSourceLines: true }).html);
  });

  it('a raw HTML element written self-closing holds the blocks after it, as in the whole render', () => {
    const source = '<div class="box"/>\n\nInside the box.\n\n</div>\n\nAfter the box.';

    const { sections } = renderer.renderSections(source, 1);

    expect(sections).toHaveLength(2);
    expect(sections[0]?.html()).toContain('Inside the box.');
  });

  it('an SVG shape written self-closing does not hold the blocks after it', () => {
    const source = '<svg><path d="M0 0h1"/></svg>\n\nAfter the picture.\n\nAnd after that.';

    const { sections } = renderer.renderSections(source, 1);

    expect(sections).toHaveLength(3);
  });

  it('a section keeps its key when only the lines above it change', () => {
    const before = renderer.renderSections('# One\n\nText.\n\n# Two\n\nMore.', 1, {
      includeSourceLines: true,
    });
    const after = renderer.renderSections('# One\n\nText\nwith a second line.\n\n# Two\n\nMore.', 1, {
      includeSourceLines: true,
    });

    expect(after.sections.at(-1)?.contentKey).toBe(before.sections.at(-1)?.contentKey);
    expect(after.sections.at(-1)?.firstLine).toBe((before.sections.at(-1)?.firstLine ?? 0) + 1);
    expect(after.sections[1]?.contentKey).not.toBe(before.sections[1]?.contentKey);
  });

  it('gives each section its headings with their levels and plain text', () => {
    const { sections } = renderer.renderSections('# The *first* `one`\n\ntext\n\n### Third level', 1);

    expect(sections.flatMap((section) => section.headings)).toEqual([
      { id: 'mdx-the-first-one', level: 1, text: 'The first one' },
      { id: 'mdx-third-level', level: 3, text: 'Third level' },
    ]);
  });
});
