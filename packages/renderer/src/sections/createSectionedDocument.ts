import type { MarkdownIt, Token } from 'markdown-it';
import type { SanitizedHtml } from '../sanitize/createHtmlSanitizer';
import type { OutlineEntry } from '../plugins/headingAnchorsPlugin';
import { HEADING_ID_PREFIX } from '../plugins/headingAnchorsPlugin';
import { lineStartsOf, sectionRanges, type TokenRange } from './sectionRanges';

/** A heading of a section as plain text, for the light form a placeholder keeps of it. */
export interface SectionHeading {
  readonly id: string;
  readonly level: number;
  readonly text: string;
}

export interface RenderedSection {
  /** The zero-based line of the full document, front matter included, where the section starts. */
  readonly firstLine: number;
  /** The line after the section's last one; the footnote definitions have no lines of their own. */
  readonly endLine: number;
  /** The ids of the headings in the section, in order. */
  readonly headingIds: readonly string[];
  /** The same headings with their levels and text. */
  readonly headings: readonly SectionHeading[];
  /** The ids of the footnote references and footnotes in the section. */
  readonly footnoteIds: readonly string[];
  /**
   * The same for two sections that draw the same, wherever they are in the document: a re-render
   * keeps a section whose key has not changed, only moving its source lines.
   */
  readonly contentKey: string;
  /** The section's sanitized HTML, made the first time it is asked for. */
  html(): string;
}

export interface SectionedDocument {
  readonly sections: readonly RenderedSection[];
  readonly outline: readonly OutlineEntry[];
  readonly frontMatter?: string;
  /**
   * Images held back because the document may not load them from the web, in the sections drawn so
   * far. Counting the rest would mean sanitizing the whole document, which is what sections avoid.
   */
  readonly blockedImageCount: () => number;
}

interface ParsedDocument {
  readonly body: string;
  readonly tokens: Token[];
  readonly environment: { readonly outline: OutlineEntry[]; readonly outlineLineOffset: number };
  readonly frontMatter: string | undefined;
}

export interface SectionedDocumentParts {
  readonly markdown: MarkdownIt;
  readonly parsed: ParsedDocument;
  readonly sectionLength: number;
  readonly sanitize: (html: string, continuesBody: boolean) => SanitizedHtml;
}

const FOOTNOTE_PREFIX = `${HEADING_ID_PREFIX}fn`;
/** What an HTML parser keeps in the head or ignores there: until something else comes, the body has not begun. */
const HEAD_CONTENT =
  /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/(?!br\b)[a-z][^>]*>|<(script|style|title|noscript|noframes|template)\b[\s\S]*?<\/\1\s*>|<(?:base|basefont|bgsound|link|meta)\b[^>]*>|\s+/iy;

export function createSectionedDocument(parts: SectionedDocumentParts): SectionedDocument {
  const { body, tokens, environment, frontMatter } = parts.parsed;
  const lineOffset = environment.outlineLineOffset;
  const ranges = sectionRanges(tokens, lineStartsOf(body), parts.sectionLength);
  const lastLine = lineOffset + body.split('\n').length;
  const firstLines = ranges.map(
    (range) => (firstLineOf(tokens, range) ?? lastLine - lineOffset) + lineOffset,
  );
  const { htmlOf, contentKeys, blockedImageCount } = sectionHtmls(parts, ranges);
  const sections = ranges.map((range, index): RenderedSection => {
    const sectionTokens = tokens.slice(range.start, range.end);
    return {
      firstLine: firstLines[index] ?? lastLine,
      endLine: firstLines[index + 1] ?? lastLine,
      headingIds: headingIdsOf(sectionTokens),
      headings: headingsOf(sectionTokens),
      footnoteIds: footnoteIdsOf(sectionTokens),
      contentKey: contentKeys[index] ?? '',
      html: () => htmlOf(index),
    };
  });
  return frontMatter === undefined
    ? { sections, outline: environment.outline, blockedImageCount }
    : { sections, outline: environment.outline, frontMatter, blockedImageCount };
}

/**
 * Each section's HTML, sanitized the first time it is asked for. The raw HTML is rendered at once,
 * which is quick, so that the tokens of the parse are not kept for the life of the document, and
 * each section lets its raw HTML go once it holds the sanitized form.
 */
function sectionHtmls(
  { markdown, parsed: { tokens, environment }, sanitize }: SectionedDocumentParts,
  ranges: readonly TokenRange[],
): { htmlOf: (index: number) => string; contentKeys: string[]; blockedImageCount: () => number } {
  const renderedHtmls = ranges.map((range) =>
    markdown.renderer.render(tokens.slice(range.start, range.end), markdown.options, environment),
  );
  const firstBodySection = firstSectionWithBody(renderedHtmls);
  const contentKeys = renderedHtmls.map(
    (rawHtml, index) => `${index > firstBodySection ? 'body' : 'start'}:${contentHashOf(rawHtml)}`,
  );
  const rawHtmls: (string | undefined)[] = renderedHtmls;
  const sanitizedHtmls = new Map<number, string>();
  const blockedImageCounts = new Map<number, number>();
  const htmlOf = (index: number) => {
    let html = sanitizedHtmls.get(index);
    if (html === undefined) {
      const sanitized = sanitize(rawHtmls[index] ?? '', index > firstBodySection);
      html = sanitized.html;
      sanitizedHtmls.set(index, html);
      blockedImageCounts.set(index, sanitized.blockedImageCount);
      rawHtmls[index] = undefined;
    }
    return html;
  };
  const blockedImageCount = () => [...blockedImageCounts.values()].reduce((sum, c) => sum + c, 0);
  return { htmlOf, contentKeys, blockedImageCount };
}

const SOURCE_LINE_MARKER = / data-mdx-source-line="\d+"/g;
/** Two FNV-1a hashes with different starting points and multipliers, for a 64-bit fingerprint. */
const HASH_SEEDS = [
  { offset: 0x811c9dc5, prime: 0x01000193 },
  { offset: 0x050c5d1f, prime: 0x0100019d },
] as const;
const HASH_RADIX = 36;

/** A short fingerprint of a section's HTML without its line markers, which move when lines above change. */
function contentHashOf(rawHtml: string): string {
  const text = rawHtml.replace(SOURCE_LINE_MARKER, '');
  const hashes = HASH_SEEDS.map(({ offset, prime }) => {
    let hash = offset;
    for (let index = 0; index < text.length; index += 1) {
      hash = Math.imul(hash ^ text.charCodeAt(index), prime) >>> 0;
    }
    return hash.toString(HASH_RADIX);
  });
  return `${String(text.length)}:${hashes.join(':')}`;
}

function firstSectionWithBody(rawHtmls: readonly string[]): number {
  const index = rawHtmls.findIndex((rawHtml) => !isOnlyHeadContent(rawHtml));
  return index === -1 ? rawHtmls.length : index;
}

/** Stops at the first piece that is not head content, so an unclosed comment or script costs one pass. */
function isOnlyHeadContent(rawHtml: string): boolean {
  for (let position = 0; position < rawHtml.length; position = HEAD_CONTENT.lastIndex) {
    HEAD_CONTENT.lastIndex = position;
    if (!HEAD_CONTENT.test(rawHtml)) return false;
  }
  return true;
}

function firstLineOf(tokens: readonly Token[], { start, end }: TokenRange): number | undefined {
  for (let index = start; index < end; index += 1) {
    const map = tokens[index]?.map;
    if (map) return map[0];
  }
  return undefined;
}

const HEADING_TEXT_TOKENS = new Set(['text', 'code_inline']);

function headingsOf(tokens: readonly Token[]): SectionHeading[] {
  return tokens.flatMap((token, index) => {
    const id = token.type === 'heading_open' ? token.attrGet('id') : null;
    if (id === null) return [];
    const children = tokens[index + 1]?.children ?? [];
    const text = children
      .filter((child) => HEADING_TEXT_TOKENS.has(child.type))
      .map((child) => child.content)
      .join('');
    return [{ id: String(id), level: Number(token.tag.slice(1)), text }];
  });
}

function headingIdsOf(tokens: readonly Token[]): string[] {
  return tokens.flatMap((token) => {
    const id = token.type === 'heading_open' ? token.attrGet('id') : null;
    return id === null ? [] : [String(id)];
  });
}

function footnoteIdsOf(tokens: readonly Token[]): string[] {
  return tokens.flatMap((token) => {
    if (token.type === 'footnote_open') return [`${FOOTNOTE_PREFIX}${footnoteNumberOf(token)}`];
    if (token.type !== 'inline') return [];
    return (token.children ?? [])
      .filter((child) => child.type === 'footnote_ref')
      .map((child) => `${FOOTNOTE_PREFIX}ref${footnoteNumberOf(child)}`);
  });
}

/** The number markdown-it-footnote shows and links by, with the repeat of a reused footnote. */
function footnoteNumberOf(token: Token): string {
  const meta = token.meta as { readonly id: number; readonly subId: number };
  const number = String(meta.id + 1);
  return meta.subId > 0 ? `${number}:${String(meta.subId)}` : number;
}
