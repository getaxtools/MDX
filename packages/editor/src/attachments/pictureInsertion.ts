import { EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state';
import { escapeAltText } from '@mdx/core';

/** The start of the line nearest to a position: a drop low on a line goes before the next line. */
export function nearestLineStart(state: EditorState, position: number): number {
  const line = state.doc.lineAt(position);
  const isCloserToNextLine = position - line.from > line.to - position && line.number < state.doc.lines;
  return isCloserToNextLine ? line.to + 1 : line.from;
}

/** Puts picture links on lines of their own at a line start, with the caret after them. */
export function pictureLinksAt(
  state: EditorState,
  lineStart: number,
  links: readonly string[],
): TransactionSpec {
  const isAtDocumentEnd = lineStart >= state.doc.length && state.doc.length > 0;
  const isLeadingBreakNeeded = isAtDocumentEnd && !state.doc.toString().endsWith('\n');
  const insert = `${isLeadingBreakNeeded ? '\n' : ''}${links.join('\n')}\n`;
  return {
    changes: { from: lineStart, insert },
    selection: EditorSelection.cursor(lineStart + insert.length),
    userEvent: 'input.drop',
    scrollIntoView: true,
  };
}

const WEB_PROTOCOLS = new Set(['http:', 'https:']);
const LINK_TARGET_SPECIAL_CHARACTERS = /[\\()&$]/g;
const BACKTICK = /`/g;
const WHITESPACE_RUN = /\s+/g;

/**
 * Pasted HTML whose only content is remote pictures becomes Markdown links to them; nothing is
 * fetched, because parsing into an inert document never loads images.
 */
export function remotePictureMarkdown(html: string, parse: (html: string) => Document): string | undefined {
  const document = parse(html);
  const text = document.body.textContent.trim();
  const links = [...document.querySelectorAll('img')]
    .map((image) => remotePictureLink(image))
    .filter((link) => link !== undefined);
  if (links.length === 0 || text !== '') return undefined;
  return links.join('\n');
}

function remotePictureLink(image: HTMLImageElement): string | undefined {
  const target = webLinkTarget(image.getAttribute('src') ?? '');
  if (target === undefined) return undefined;
  const altText = (image.getAttribute('alt') ?? '').replace(WHITESPACE_RUN, ' ').trim();
  return `![${escapeAltText(altText)}](${target})`;
}

/** Escaped rather than encoded where encoding would change the address, as `&` in a query would. */
function webLinkTarget(source: string): string | undefined {
  if (!URL.canParse(source)) return undefined;
  const address = new URL(source);
  if (!WEB_PROTOCOLS.has(address.protocol)) return undefined;
  return address.href.replace(BACKTICK, '%60').replace(LINK_TARGET_SPECIAL_CHARACTERS, String.raw`\$&`);
}
