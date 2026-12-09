import { describe, expect, it } from 'vitest';
import { createMarkdownRenderer } from '../createMarkdownRenderer';
import { slugify } from './headingAnchorsPlugin';

const renderer = createMarkdownRenderer({ window });

/** Titles that collide with each other and with the suffixed ids of each other. */
const COLLIDING_TITLES = ['h', 'h-1', 'H', 'h 1', 'h-2', 'h-1-1', 'h-10', 'section', '!!!', 'section-1'];

function mixedTitles(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => COLLIDING_TITLES[((index * index + 3 * index) % 17) % COLLIDING_TITLES.length] ?? 'h',
  );
}

/** GitHub's rule written the plain way: try -1, -2… from the start for every heading. */
function idsTriedFromTheStart(titles: readonly string[]): string[] {
  const issued = new Set<string>();
  return titles.map((title) => {
    const baseId = `mdx-${slugify(title)}`;
    let id = baseId;
    for (let suffix = 1; issued.has(id); suffix += 1) id = `${baseId}-${String(suffix)}`;
    issued.add(id);
    return id;
  });
}

function idsOf(titles: readonly string[]): string[] {
  const source = titles.map((title) => `# ${title}`).join('\n');
  return renderer.outlineOf(source).map((entry) => entry.id);
}

describe('heading anchors', () => {
  it('gives repeated headings the first free suffix, passing over ids other headings took', () => {
    expect(idsOf(['h-2', 'h', 'h', 'h', 'h-1', 'h', 'h-1'])).toEqual([
      'mdx-h-2',
      'mdx-h',
      'mdx-h-1',
      'mdx-h-3',
      'mdx-h-1-1',
      'mdx-h-4',
      'mdx-h-1-2',
    ]);
  });

  it('gives a long run of colliding headings the same ids as trying every suffix in turn', () => {
    const titles = mixedTitles(600);

    const ids = idsOf(titles);

    expect(ids).toEqual(idsTriedFromTheStart(titles));
    expect(new Set(ids).size).toBe(titles.length);
  });

  it('starts the suffixes again for each document', () => {
    idsOf(['h', 'h', 'h']);

    expect(idsOf(['h', 'h'])).toEqual(['mdx-h', 'mdx-h-1']);
  });
});
