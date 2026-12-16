import { describe, expect, it } from 'vitest';
import { findSectionMatches, revealSectionMatch, type SectionedFindTarget } from './findInSections';
import { MAX_FIND_MATCHES } from './findTextRanges';

/** Sections given as HTML; only those asked for are put in the page. */
function targetOf(htmls: readonly string[]): SectionedFindTarget & { readonly drawn: Set<number> } {
  const drawn = new Set<number>();
  const elements = htmls.map(() => document.createElement('div'));
  return {
    drawn,
    sectionCount: htmls.length,
    textPiecesOf(section) {
      const template = document.createElement('template');
      template.innerHTML = htmls[section] ?? '';
      const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
      const pieces: string[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) pieces.push(node.nodeValue ?? '');
      return pieces;
    },
    drawSection(section) {
      drawn.add(section);
      const element = elements[section];
      if (element) element.innerHTML = htmls[section] ?? '';
      return element;
    },
  };
}

const query = (text: string, options = {}) => ({
  text,
  isCaseSensitive: false,
  isWholeWord: false,
  ...options,
});

describe('findInSections', () => {
  it('counts the matches of every section without drawing any', () => {
    const target = targetOf(['<p>alpha beta</p>', '<p>beta</p>', '<p>alpha <b>alpha</b></p>']);

    const matches = findSectionMatches(target, query('alpha'));

    expect(matches).toEqual([
      { section: 0, ordinal: 0 },
      { section: 2, ordinal: 0 },
      { section: 2, ordinal: 1 },
    ]);
    expect(target.drawn.size).toBe(0);
  });

  it('matches within one piece of text, as find in page does', () => {
    const target = targetOf(['<p>al<b>pha</b></p>']);

    expect(findSectionMatches(target, query('alpha'))).toEqual([]);
  });

  it('applies match case and whole word', () => {
    const target = targetOf(['<p>Alpha alphabet</p>', '<p>alpha</p>']);

    expect(findSectionMatches(target, query('alpha', { isCaseSensitive: true }))).toEqual([
      { section: 0, ordinal: 0 },
      { section: 1, ordinal: 0 },
    ]);
    expect(findSectionMatches(target, query('alpha', { isWholeWord: true }))).toEqual([
      { section: 0, ordinal: 0 },
      { section: 1, ordinal: 0 },
    ]);
  });

  it('stops counting at the most matches find in page shows', () => {
    const many = `<p>${'a '.repeat(MAX_FIND_MATCHES)}</p>`;

    expect(findSectionMatches(targetOf([many, many]), query('a'))).toHaveLength(MAX_FIND_MATCHES);
  });

  it('draws the section of a match and gives its matches in the page', () => {
    const target = targetOf(['<p>alpha</p>', '<p>alpha and alpha</p>']);

    const shown = revealSectionMatch(target, { section: 1, ordinal: 1 }, query('alpha'));

    expect(target.drawn).toEqual(new Set([1]));
    expect(shown?.ranges).toHaveLength(2);
    expect(shown?.current).toBe(1);
  });

  it('takes the last match there when a drawn section holds fewer', () => {
    const target = targetOf(['<p>alpha</p>']);

    expect(revealSectionMatch(target, { section: 0, ordinal: 3 }, query('alpha'))?.current).toBe(0);
  });
});
