import type { MarkdownIt, Token } from 'markdown-it';
import type { OutlineEntry } from '../plugins/headingAnchorsPlugin';
import { HEADING_ID_PREFIX } from '../plugins/headingAnchorsPlugin';
import { lineStartsOf, sectionRanges, type TokenRange } from './sectionRanges';

export interface RenderedSection {
  /** The zero-based line of the full document, front matter included, where the section starts. */
  readonly firstLine: number;
  /** The line after the section's last one; the footnote definitions have no lines of their own. */
  readonly endLine: number;
  /** The ids of the headings in the section, in order. */
  readonly headingIds: readonly string[];
  /** The ids of the footnote references and footnotes in the section. */
  readonly footnoteIds: readonly string[];
  /** The section's sanitized HTML, made the first time it is asked for. */
  html(): string;
}

export interface SectionedDocument {
  readonly sections: readonly RenderedSection[];
  readonly outline: readonly OutlineEntry[];
  readonly frontMatter?: string;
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
  readonly sanitize: (html: string, continuesBody: boolean) => string;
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
  const htmlOf = sectionHtmls(parts, ranges);
  const sections = ranges.map((range, index): RenderedSection => {
    const sectionTokens = tokens.slice(range.start, range.end);
    return {
      firstLine: firstLines[index] ?? lastLine,
      endLine: firstLines[index + 1] ?? lastLine,
      headingIds: headingIdsOf(sectionTokens),
      footnoteIds: footnoteIdsOf(sectionTokens),
      html: () => htmlOf(index),
    };
  });
  return frontMatter === undefined
    ? { sections, outline: environment.outline }
    : { sections, outline: environment.outline, frontMatter };
}

/**
 * Each section's HTML, sanitized the first time it is asked for. The raw HTML is rendered at once,
 * which is quick, so that the tokens of the parse are not kept for the life of the document.
 */
function sectionHtmls(
  { markdown, parsed: { tokens, environment }, sanitize }: SectionedDocumentParts,
  ranges: readonly TokenRange[],
): (index: number) => string {
  const rawHtmls = ranges.map((range) =>
    markdown.renderer.render(tokens.slice(range.start, range.end), markdown.options, environment),
  );
  const sanitizedHtmls = new Map<number, string>();
  let firstBodySection: number | undefined;
  return (index) => {
    let html = sanitizedHtmls.get(index);
    if (html === undefined) {
      firstBodySection ??= firstSectionWithBody(rawHtmls);
      html = sanitize(rawHtmls[index] ?? '', index > firstBodySection);
      sanitizedHtmls.set(index, html);
    }
    return html;
  };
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
