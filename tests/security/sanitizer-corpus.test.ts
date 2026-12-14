import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it } from 'vitest';

const CORPUS_FOLDER = join(import.meta.dirname, '..', 'fixtures', 'malicious');
const FORBIDDEN_ELEMENTS =
  'script, iframe, object, embed, form, style, base, meta, link, textarea, button, foreignObject';
const SCRIPT_CAPABLE_URL = /^\s*(javascript|vbscript|data:text\/html|file):/i;
const REMOTE_URL = /^(https?:)?\/\//i;
const URL_ATTRIBUTES = ['href', 'src', 'xlink:href', 'action', 'formaction'];

const corpusFiles = readdirSync(CORPUS_FOLDER).filter((file) => file.endsWith('.md') && file !== 'README.md');
const renderer = createMarkdownRenderer({
  window,
  resolveResourceUrl: (relativeUrl) => `asset://docs/${relativeUrl}`,
});

/** The smallest sections, so that every block of a corpus file is sanitized on its own. */
const SMALLEST_SECTION_LENGTH = 1;

type Rendering = (source: string) => string[];

/** What the reader is told, through the same path the status bar reads. */
type ReportedCount = (source: string) => number;

const RENDERINGS: [string, Rendering, ReportedCount][] = [
  [
    'whole',
    (source) => [renderer.render(source).html],
    (source) => renderer.render(source).blockedImageCount,
  ],
  [
    'in sections',
    (source) =>
      renderer.renderSections(source, SMALLEST_SECTION_LENGTH).sections.map((section) => section.html()),
    (source) => {
      const { sections, blockedImageCount } = renderer.renderSections(source, SMALLEST_SECTION_LENGTH);
      sections.forEach((section) => section.html());
      return blockedImageCount();
    },
  ],
];

function corpusSource(file: string): string {
  return readFileSync(join(CORPUS_FOLDER, file), 'utf8');
}

/** Each part is parsed into a container of its own, as the page draws a section. */
function renderCorpusFile(file: string, rendering: Rendering): HTMLElement {
  const container = document.createElement('div');
  for (const html of rendering(corpusSource(file))) {
    const part = document.createElement('div');
    part.innerHTML = html;
    container.append(part);
  }
  return container;
}

describe('sanitizer corpus', () => {
  it('has corpus files to check', () => {
    expect(corpusFiles.length).toBeGreaterThan(0);
  });

  it.each(corpusFiles)('every section of %s is sanitized like the whole document', (file) => {
    const [whole, inSections] = RENDERINGS.map(([, rendering]) => rendering(corpusSource(file)).join(''));

    expect(inSections).toBe(whole);
  });

  describe.each(
    corpusFiles.flatMap((file) =>
      RENDERINGS.map(([name, rendering, reportedCount]) => ({ file, name, rendering, reportedCount })),
    ),
  )('$file rendered $name', ({ file, rendering, reportedCount }) => {
    const renderCorpus = () => renderCorpusFile(file, rendering);
    const elements = () => [...renderCorpus().querySelectorAll('*')];

    it('contains no executable or embedding elements', () => {
      expect(renderCorpus().querySelectorAll(FORBIDDEN_ELEMENTS)).toHaveLength(0);
    });

    it('contains no event handler attributes', () => {
      const handlers = elements().flatMap((element) =>
        element.getAttributeNames().filter((name) => name.toLowerCase().startsWith('on')),
      );

      expect(handlers).toEqual([]);
    });

    it('contains no script-capable URLs', () => {
      const dangerousUrls = elements().flatMap((element) =>
        URL_ATTRIBUTES.map((name) => element.getAttribute(name) ?? '').filter((value) =>
          SCRIPT_CAPABLE_URL.test(value),
        ),
      );

      expect(dangerousUrls).toEqual([]);
    });

    it('contains no inline styles, srcset or remote image sources', () => {
      const offending = elements().filter(
        (element) =>
          element.hasAttribute('style') ||
          element.hasAttribute('srcset') ||
          REMOTE_URL.test(element.getAttribute('src') ?? ''),
      );

      expect(offending.map((element) => element.outerHTML)).toEqual([]);
    });

    it('keeps out every element that would fetch from the web on its own', () => {
      const fetching = elements()
        .filter((element) => element.tagName.toLowerCase() !== 'a')
        .filter((element) =>
          ['src', 'href', 'xlink:href', 'srcset', 'poster', 'data', 'background'].some((attribute) =>
            REMOTE_URL.test(element.getAttribute(attribute) ?? ''),
          ),
        );

      expect(fetching.map((element) => element.outerHTML)).toEqual([]);
    });

    it('marks an image as held back only when it came from the web and shows nothing in its place', () => {
      const held = [...renderCorpus().querySelectorAll('img[data-mdx-blocked-src]')];
      const sources = held.map((image) => image.getAttribute('data-mdx-blocked-src') ?? '');

      expect(sources.filter((source) => !REMOTE_URL.test(source))).toEqual([]);
      expect(held.filter((image) => image.hasAttribute('src')).map((image) => image.outerHTML)).toEqual([]);
    });

    it('reports exactly as many held-back images as it marks', () => {
      const marked = renderCorpus().querySelectorAll('img[data-mdx-blocked-src]').length;

      expect(reportedCount(corpusSource(file))).toBe(marked);
    });

    it('contains no clobbering names or unprefixed ids', () => {
      const offending = elements().filter(
        (element) => element.hasAttribute('name') || (element.id !== '' && !element.id.startsWith('mdx-')),
      );

      expect(offending.map((element) => element.outerHTML)).toEqual([]);
    });

    it('contains only disabled checkboxes as inputs', () => {
      const inputs = [...renderCorpus().querySelectorAll('input')];

      expect(inputs.every((input) => input.type === 'checkbox' && input.disabled)).toBe(true);
    });
  });

  // A reader acts on this number, so a document must not be able to talk it up or down.
  describe.each([
    ['a comment', 'text <!--<img src="https://example.com/a.png">--> more'],
    ['an attribute value', `<p title='<img src="https://example.com/a.png">'>x</p>`],
    ['a discarded container', '<template><img src="https://example.com/a.png"></template>'],
    ['an earlier quoted src', `<img alt="x src='q.png'" src="https://example.com/a.png">`],
    ['a closing bracket in an attribute', '<img alt="a>b" src="https://example.com/a.png">'],
    ['leading whitespace', '<img src="  https://example.com/a.png">'],
    ['an entity in the scheme', '<img src="&#104;ttps://example.com/a.png">'],
  ])('a remote image written with %s', (_spelling, source) => {
    it('is counted exactly as often as it is marked', () => {
      const container = document.createElement('div');
      container.innerHTML = renderer.render(source).html;

      expect(renderer.render(source).blockedImageCount).toBe(
        container.querySelectorAll('img[data-mdx-blocked-src]').length,
      );
    });
  });

  // The hold-back test reads the source text, so a reference that only becomes remote once it is
  // resolved against a web address slips past it. Refusing it is the resolver's job, kept by
  // resolveWebImage's own tests and by the consent check the viewer puts in front of it.
  describe('a relative picture reference', () => {
    const relative = '![Diagram](images/diagram.png)';

    it('is neither held back nor counted, because its text is not remote', () => {
      const rendering = renderer.render(relative);
      const container = document.createElement('div');
      container.innerHTML = rendering.html;

      expect(rendering.blockedImageCount).toBe(0);
      expect(container.querySelectorAll('img[data-mdx-blocked-src]')).toHaveLength(0);
    });

    it('is handed to the resolver even while remote pictures are held back', () => {
      const asked: string[] = [];
      const asking = createMarkdownRenderer({
        window,
        resolveResourceUrl: (source) => {
          asked.push(source);
          return undefined;
        },
      });

      asking.render(relative, { loadRemoteImages: false });

      expect(asked).toEqual(['images/diagram.png']);
    });
  });
});
