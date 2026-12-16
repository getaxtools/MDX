import type { Env, MarkdownIt, Token } from 'markdown-it';

export const HEADING_ID_PREFIX = 'mdx-';

/** What a heading is in a spec document: a delta section, a requirement or a scenario. */
export type OutlineRole = 'deltaSection' | 'requirement' | 'scenario';

export interface OutlineEntry {
  readonly level: number;
  readonly text: string;
  readonly id: string;
  /** The zero-based line of the full document, front matter included, where the heading starts. */
  readonly line: number;
  readonly role?: OutlineRole | undefined;
}

export type OutlineEnvironment = Env & {
  outline: OutlineEntry[];
  /** Lines of front matter hidden before the parsed body. */
  outlineLineOffset?: number;
};

const SLUG_TOKEN_TYPES = new Set(['text', 'code_inline']);
const LABEL_TOKEN_TYPES = new Set(['text', 'code_inline', 'emoji', 'mdx_math_inline']);

export function slugify(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
  return slug === '' ? 'section' : slug;
}

export function headingAnchorsPlugin(markdown: MarkdownIt): void {
  markdown.core.ruler.push('mdx_heading_anchors', (state) => {
    const environment = state.env as OutlineEnvironment;
    const issuedIds = new IssuedIds();

    state.tokens.forEach((token, index) => {
      if (token.type !== 'heading_open') return;
      const children = state.tokens[index + 1]?.children ?? [];
      const id = issuedIds.issue(`${HEADING_ID_PREFIX}${slugify(textOf(children, SLUG_TOKEN_TYPES))}`);
      token.attrSet('id', id);
      environment.outline.push({
        level: Number(token.tag.slice(1)),
        text: textOf(children, LABEL_TOKEN_TYPES).replace(/\s+/g, ' ').trim(),
        id,
        line: (token.map?.[0] ?? 0) + (environment.outlineLineOffset ?? 0),
      });
    });
  });
}

function textOf(children: readonly Token[], tokenTypes: ReadonlySet<string>): string {
  return children
    .filter((child) => tokenTypes.has(child.type))
    .map((child) => child.content)
    .join('');
}

/** GitHub's rule: add -1, -2… until the id is not taken, so "Intro", "Intro", "Intro 1" stay distinct. */
class IssuedIds {
  private readonly taken = new Set<string>();
  // Ids are never given back, so suffixes found taken need no second look; trying them all again
  // for every repeated heading takes seconds in a hostile document.
  private readonly nextSuffixes = new Map<string, number>();

  issue(baseId: string): string {
    let id = baseId;
    let suffix = this.nextSuffixes.get(baseId) ?? 1;
    for (; this.taken.has(id); suffix += 1) id = `${baseId}-${String(suffix)}`;
    this.nextSuffixes.set(baseId, suffix);
    this.taken.add(id);
    return id;
  }
}
