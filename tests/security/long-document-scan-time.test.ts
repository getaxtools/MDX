import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it } from 'vitest';

const MEGABYTE = 1024 * 1024;
const SECTION_LENGTH = 4096;
/** A quadratic scan of these sources takes about a minute; one pass takes a few milliseconds. */
const ONE_PASS_BUDGET_MS = 1000;
/** One pass takes over a second when the whole suite runs with coverage; a quadratic one takes three or more alone. */
const HEADING_IDS_BUDGET_MS = 2500;

const renderer = createMarkdownRenderer({ window });

describe('a long document shown in sections', () => {
  it.each([
    ['a tag never closed inside raw HTML', `<pre>\n${'<a '.repeat(MEGABYTE / 3)}`],
    ['a closing tag never ended', `<pre>\n${'</a'.repeat(MEGABYTE / 3)}`],
    ['a comment never closed', '<!--'.repeat(MEGABYTE / 4)],
    ['a script never closed', `<script>${'<script '.repeat(MEGABYTE / 8)}`],
    ['a doctype never closed', '<!doctype'.repeat(MEGABYTE / 9)],
    ['closing tags never ended at the top level', '</div '.repeat(MEGABYTE / 6)],
    ['an attribute quote never closed', `<div>\n${'<a title="'.repeat(MEGABYTE / 10)}`],
    ['many short scripts', '<script></script>'.repeat(MEGABYTE / 17)],
    ['bogus comments never ended', `<div>\n${'</ <?x'.repeat(MEGABYTE / 6)}`],
  ])('reads a megabyte of %s in one pass', (_, source) => {
    const startedAt = performance.now();

    renderer.renderSections(source, SECTION_LENGTH);

    expect(performance.now() - startedAt).toBeLessThan(ONE_PASS_BUDGET_MS);
  });

  it.each([
    ['plain headings', '# h\n', 12_000],
    ['headings holding raw HTML', '# h <i>x</i>\n', MEGABYTE / 4 / 13],
  ])('gives thousands of %s with the same text their ids in one pass', (_, heading, repeats) => {
    const count = Math.floor(repeats);
    const startedAt = performance.now();

    const { sections } = renderer.renderSections(heading.repeat(count), SECTION_LENGTH);

    expect(performance.now() - startedAt).toBeLessThan(HEADING_IDS_BUDGET_MS);
    expect(sections.at(-1)?.headingIds.at(-1)).toMatch(new RegExp(`-${String(count - 1)}$`));
  });
});
