import { findTextRanges, matchOffsets, MAX_FIND_MATCHES, type FindQuery } from './findTextRanges';

/** A document shown in sections, of which only some are in the page. */
export interface SectionedFindTarget {
  readonly sectionCount: number;
  /** A section's text in the pieces the page holds it in, one per text node. */
  textPiecesOf(section: number): readonly string[];
  /** Draws a section, if it is not in the page, and gives its element. */
  drawSection(section: number): HTMLElement | undefined;
}

/** A match as the section it is in and how many matches come before it in that section. */
export interface SectionMatch {
  readonly section: number;
  readonly ordinal: number;
}

/** The matches drawn for a match stepped to: those of its section, and which of them it is. */
export interface RevealedMatch {
  readonly ranges: readonly Range[];
  readonly current: number;
}

/** Every match in the whole document, drawn or not, matched as find in page matches the page. */
export function findSectionMatches(target: SectionedFindTarget, query: FindQuery): SectionMatch[] {
  if (query.text.length === 0) return [];
  const matches: SectionMatch[] = [];
  for (let section = 0; section < target.sectionCount && matches.length < MAX_FIND_MATCHES; section += 1) {
    const count = target
      .textPiecesOf(section)
      .reduce((total, piece) => total + matchOffsets(piece, query.text, query).length, 0);
    for (let ordinal = 0; ordinal < count; ordinal += 1) matches.push({ section, ordinal });
  }
  return matches.slice(0, MAX_FIND_MATCHES);
}

/**
 * Draws the section of a match and finds its matches in the page. Formulas and code colouring can
 * change a drawn section's text a little, so the match is the nearest one that is there.
 */
export function revealSectionMatch(
  target: SectionedFindTarget,
  match: SectionMatch,
  query: FindQuery,
): RevealedMatch | undefined {
  const element = target.drawSection(match.section);
  if (!element) return undefined;
  const ranges = findTextRanges(element, query.text, query);
  return ranges.length === 0 ? undefined : { ranges, current: Math.min(match.ordinal, ranges.length - 1) };
}
