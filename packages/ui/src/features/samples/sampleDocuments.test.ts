import { runInjectionCheck } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import { createMarkdownRenderer, createRichBlockRenderer } from '@mdx/renderer';
import { describe, expect, it } from 'vitest';
import { loadSampleText, SAMPLE_IDS, sampleDocumentName } from './sampleDocuments';

const renderer = createMarkdownRenderer({ window });
const MARKDOWN_IMAGE = /!\[[^\]]*\]\(/g;
const REMOTE_ADDRESS = /^\s*(?:[a-z][a-z0-9+.-]*:)?\/\//i;
const FENCED_CODE = /^```[\s\S]*?^```/gm;
const CODE_SPAN = /`[^`\n]*`/g;
const RAW_HTML = /<[a-z!/?]/i;
/** Characters a file name cannot hold, so Save As could not suggest it. */
const NOT_IN_FILE_NAMES = /[\\/:*?"<>|]/;

async function renderedSample(sample: (typeof SAMPLE_IDS)[number]) {
  const text = await loadSampleText(sample);
  const { html } = renderer.render(text, { resolveResourceUrl: () => undefined });
  const page = document.createElement('div');
  page.innerHTML = html;
  return { text, page };
}

describe.each(SAMPLE_IDS)('the %s sample', (sample) => {
  it('names its tab with a title a file can be saved under', () => {
    const name = sampleDocumentName(sample, createTranslator());

    expect(name).toMatch(/^Sample - .+\.md$/);
    expect(name).not.toMatch(NOT_IN_FILE_NAMES);
  });

  it('keeps every picture it holds, each one inside the document', async () => {
    const { text, page } = await renderedSample(sample);

    const sources = [...page.querySelectorAll('img')].map((image) => image.getAttribute('src') ?? '');

    expect(sources).toHaveLength(text.match(MARKDOWN_IMAGE)?.length ?? 0);
    expect(sources.filter((source) => !source.startsWith('data:image/png;base64,'))).toEqual([]);
  });

  it('leads every link to a heading of its own to something in the document', async () => {
    const { page } = await renderedSample(sample);

    const broken = [...page.querySelectorAll('a[href^="#"]')]
      .map((link) => (link.getAttribute('href') ?? '').slice(1))
      .filter((id) => !page.querySelector(`[id="${id}"], [id="mdx-${id}"]`));

    expect(broken).toEqual([]);
  });

  it('holds no raw HTML, so the sanitizer has nothing of its text to remove', async () => {
    const text = await loadSampleText(sample);

    expect(text.replace(FENCED_CODE, '').replace(CODE_SPAN, '')).not.toMatch(RAW_HTML);
  });

  it('leads to no address outside this computer', async () => {
    const { page } = await renderedSample(sample);

    const addresses = [...page.querySelectorAll('[href], [src]')].map(
      (element) => element.getAttribute('href') ?? element.getAttribute('src') ?? '',
    );

    expect(addresses.filter((address) => REMOTE_ADDRESS.test(address))).toEqual([]);
  });

  it('gives the prompt injection check nothing to report', async () => {
    const text = await loadSampleText(sample);

    const { findings } = runInjectionCheck({ text, origin: 'untitled', trigger: 'manual' });

    expect(findings).toEqual([]);
  });
});

describe('what the samples show', () => {
  it('shows headings, task lists, tables, code and quotes in Markdown Basics', async () => {
    const { page } = await renderedSample('markdownBasics');

    for (const element of [
      'h2',
      'h3',
      'input[type="checkbox"]',
      'table',
      'pre code',
      'blockquote blockquote',
    ])
      expect(page.querySelector(element), element).not.toBeNull();
  });

  it('shows footnotes, definitions, marks, abbreviations and every alert in Extended Syntax', async () => {
    const { page } = await renderedSample('extendedSyntax');

    for (const element of ['.footnotes', 'dl dt', 'sub', 'sup', 'mark', 'abbr'])
      expect(page.querySelector(element), element).not.toBeNull();
    expect(page.querySelectorAll('.markdown-alert')).toHaveLength(5);
    expect(page.textContent).toContain('\u{1F680}');
  });

  it('keeps the front matter of Extended Syntax apart from its text', async () => {
    const text = await loadSampleText('extendedSyntax');

    const { html, frontMatter } = renderer.render(text, { resolveResourceUrl: () => undefined });

    expect(frontMatter).toContain('title: Extended syntax');
    expect(html).not.toContain('title: Extended syntax');
  });

  it('typesets every formula in Math without an error', async () => {
    const { page } = await renderedSample('math');

    await createRichBlockRenderer({ window }).renderInto(page, { isStillShown: () => true });

    const formulas = page.querySelectorAll('.mdx-math-inline, .mdx-math-display');
    expect(formulas.length).toBeGreaterThan(8);
    expect(page.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(formulas.length);
    expect(page.querySelector('.katex-error')).toBeNull();
  });
});
