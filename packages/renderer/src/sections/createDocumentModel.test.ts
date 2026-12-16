import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMarkdownRenderer } from '../createMarkdownRenderer';
import { createDocumentModel } from './createDocumentModel';

const SMALL_DOCUMENT = readFileSync(
  join(import.meta.dirname, '..', '..', '..', '..', 'tests', 'fixtures', 'documents', 'gfm-showcase.md'),
  'utf8',
);
const SMALLEST_SECTION_LENGTH = 1;

const renderer = createMarkdownRenderer({ window });

function modelOf(source: string) {
  return createDocumentModel(renderer.renderSections(source, SMALLEST_SECTION_LENGTH).sections, document);
}

describe('createDocumentModel', () => {
  it("the model's text equals the page's text for a small document", () => {
    const model = modelOf(SMALL_DOCUMENT);
    const article = document.createElement('article');
    article.innerHTML = renderer.render(SMALL_DOCUMENT).html;

    const text = model.sections.map((_, index) => model.textOf(index)).join('');

    expect(model.sections.length).toBeGreaterThan(1);
    expect(text).toBe(article.textContent);
  });

  it("gives a section's text in the pieces the page holds it in", () => {
    const model = modelOf('Some **bold** text');

    expect(model.textPiecesOf(0)).toEqual(['Some ', 'bold', ' text', '\n']);
    expect(model.textOf(0)).toBe('Some bold text\n');
  });

  it('every heading id maps to its section', () => {
    const model = modelOf(SMALL_DOCUMENT);
    const { outline } = renderer.render(SMALL_DOCUMENT);

    for (const heading of outline) {
      const index = model.sectionOfAnchor(heading.id);

      expect(index).toBeDefined();
      expect(model.anchorsOf(index ?? -1)).toContain(heading.id);
    }
  });

  it('finds the footnotes and their references', () => {
    const model = modelOf('A claim.[^1]\n\n# Later\n\n[^1]: The source.');

    expect(model.sectionOfAnchor('mdx-fnref1')).toBe(0);
    expect(model.sectionOfAnchor('mdx-fn1')).toBe(model.sections.length - 1);
  });

  it('finds an id written in raw HTML', () => {
    const model = modelOf('# First\n\ntext\n\n<a id="mdx-written-anchor"></a>\n\nmore');

    expect(model.sectionOfAnchor('mdx-written-anchor')).toBe(2);
  });

  it('knows no section for an id the document does not have', () => {
    expect(modelOf('# Only\n\ntext').sectionOfAnchor('mdx-missing')).toBeUndefined();
  });

  it('finds a heading without sanitizing any section', () => {
    let sanitized = 0;
    const counting = createMarkdownRenderer({
      window,
      resolveResourceUrl: (url) => {
        sanitized += 1;
        return url;
      },
    });
    const { sections } = counting.renderSections(
      '![a](a.png)\n\n# Far\n\n![b](b.png)',
      SMALLEST_SECTION_LENGTH,
    );

    expect(createDocumentModel(sections, document).sectionOfAnchor('mdx-far')).toBe(1);
    expect(sanitized).toBe(0);
  });
});
