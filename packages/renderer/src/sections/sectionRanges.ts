import type { Token } from 'markdown-it';
import { OpenHtmlElements } from './OpenHtmlElements';

const FRAMESET_TAG = /<frameset/i;
const TOP_LEVEL = -1;

/** The tokens of one section: from `start` up to, not including, `end`. */
export interface TokenRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Cuts the token stream before top-level blocks, about every `sectionLength` characters of source,
 * so a list, quote, table or callout is never split. Raw HTML that leaves an element open keeps the
 * blocks after it in its section until the element is closed, because the browser would otherwise
 * close it at the section's end; a document whose raw HTML never closes stays one section from
 * there. An end tag in another Markdown block, such as a table cell, is taken not to close it. A
 * document with a frameset tag stays one section, because the browser reads that tag differently
 * at the start of a part. The footnote definitions always start a section of their own.
 */
export function sectionRanges(
  tokens: readonly Token[],
  lineStarts: readonly number[],
  sectionLength: number,
): TokenRange[] {
  if (tokens.some((token) => rawHtmlOf(token).some((html) => FRAMESET_TAG.test(html)))) {
    return [{ start: 0, end: tokens.length }];
  }
  const ranges: TokenRange[] = [];
  let start = 0;
  let startOffset = 0;
  const openBlocks: number[] = [];
  const openElements = new OpenHtmlElements();
  tokens.forEach((token, index) => {
    const isBetweenBlocks = openBlocks.length === 0 && !openElements.isAnyOpen && index > start;
    const offset = token.map ? lineStarts[token.map[0]] : undefined;
    if (isBetweenBlocks && startsSection(token, offset, startOffset + sectionLength)) {
      ranges.push({ start, end: index });
      start = index;
      startOffset = offset ?? startOffset;
    }
    const block = enclosingBlockAfter(openBlocks, token, index);
    for (const html of rawHtmlOf(token)) openElements.read(html, block);
  });
  ranges.push({ start, end: tokens.length });
  return ranges;
}

function enclosingBlockAfter(openBlocks: number[], token: Token, index: number): number {
  if (token.nesting === 1) openBlocks.push(index);
  if (token.nesting === -1) openBlocks.pop();
  return openBlocks.at(-1) ?? TOP_LEVEL;
}

function startsSection(token: Token, offset: number | undefined, sectionEnd: number): boolean {
  return token.type === 'footnote_block_open' || (offset !== undefined && offset >= sectionEnd);
}

/** The offset in the text where each line starts. */
export function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) {
    starts.push(index + 1);
  }
  return starts;
}

function rawHtmlOf(token: Token): string[] {
  if (token.type === 'html_block') return [token.content];
  if (token.type !== 'inline') return [];
  return (token.children ?? []).filter((child) => child.type === 'html_inline').map((child) => child.content);
}
