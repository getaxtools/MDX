import type { SectionHost } from './SectionHost';

/** A copy of the whole document laid out off screen, for exports that read every section. */
export interface WholeDocumentCopy {
  readonly element: HTMLElement;
  remove(): void;
}

export interface WholeDocumentParts {
  /** The shown article, whose look the copy takes so that its text is laid out the same way. */
  readonly article: HTMLElement;
  readonly html: string;
  readonly decorate: (element: HTMLElement) => Promise<unknown>;
}

export const DECORATION_WAIT_LIMIT_MS = 5_000;

/**
 * Builds the whole document in an element of its own, outside the view and the accessibility
 * tree, with code coloured and formulas typeset as on the page. Laid out, so that its text keeps
 * the line breaks a reader sees.
 */
export async function wholeDocumentCopy({
  article,
  html,
  decorate,
}: WholeDocumentParts): Promise<WholeDocumentCopy> {
  const element = article.ownerDocument.createElement('article');
  element.className = article.className;
  for (const attribute of ['data-typography', 'lang', 'dir']) {
    const value = article.getAttribute(attribute);
    if (value !== null) element.setAttribute(attribute, value);
  }
  element.setAttribute('aria-hidden', 'true');
  Object.assign(element.style, {
    position: 'fixed',
    left: '-100000px',
    top: '0',
    width: `${String(article.clientWidth)}px`,
    pointerEvents: 'none',
  });
  element.innerHTML = html;
  article.ownerDocument.body.append(element);
  try {
    await decorationOrWaitLimit(decorate(element));
  } catch (error) {
    element.remove();
    throw error;
  }
  return { element, remove: () => element.remove() };
}

/** Code or formulas that never finish must not hold a copy: it goes on with what is ready. */
async function decorationOrWaitLimit(decoration: Promise<unknown>): Promise<void> {
  let stopWaiting: ReturnType<typeof globalThis.setTimeout> | undefined;
  const waitLimit = new Promise<void>((resolve) => {
    stopWaiting = globalThis.setTimeout(resolve, DECORATION_WAIT_LIMIT_MS);
  });
  // A failure after the limit has no one to tell.
  decoration.catch(() => undefined);
  try {
    await Promise.race([decoration, waitLimit]);
  } finally {
    globalThis.clearTimeout(stopWaiting);
  }
}

/** Text and HTML for a selection, when the page alone cannot give them. */
export interface SelectedContent {
  readonly text: string;
  readonly html: DocumentFragment;
}

/**
 * The content of a selection that reaches across placeholders, such as Select All: its drawn ends
 * from the page, the sections between from the document. Undefined when every section it covers
 * is drawn, so that the browser copies as it always does.
 */
export function selectedSectionContent(
  host: SectionHost,
  selection: Selection | null,
): SelectedContent | undefined {
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : undefined;
  if (!range || range.collapsed) return undefined;
  const first = sectionAtBoundary(host, [range.startContainer, range.startOffset], 'start') ?? 0;
  const last = sectionAtBoundary(host, [range.endContainer, range.endOffset], 'end') ?? host.sectionCount - 1;
  const covered = Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
  if (covered.every((index) => host.isDrawn(index))) return undefined;
  const document = range.startContainer.ownerDocument ?? globalThis.document;
  const html = document.createDocumentFragment();
  let text = '';
  for (const index of covered) {
    const part = selectedPartOf(host, index, range);
    text += part.text;
    html.append(part.html);
  }
  return { text, html };
}

/**
 * The section a selection boundary is in. A boundary between sections, as when a whole article is
 * selected, belongs to the section after it at the start and the one before it at the end.
 */
function sectionAtBoundary(
  host: SectionHost,
  [node, offset]: [Node, number],
  side: 'start' | 'end',
): number | undefined {
  const inside = host.sectionIndexOf(node);
  if (inside !== undefined) return inside;
  const child = node.childNodes[side === 'start' ? offset : offset - 1];
  return child ? host.sectionIndexOf(child) : undefined;
}

function selectedPartOf(host: SectionHost, index: number, selection: Range): { text: string; html: Node } {
  const element = host.elementOf(index);
  if (!element || !host.isDrawn(index)) {
    const { html, text } = host.contentOf(index);
    const template = (element?.ownerDocument ?? globalThis.document).createElement('template');
    template.innerHTML = html;
    return { text, html: template.content };
  }
  const part = element.ownerDocument.createRange();
  part.selectNodeContents(element);
  if (selection.compareBoundaryPoints(Range.START_TO_START, part) > 0) {
    part.setStart(selection.startContainer, selection.startOffset);
  }
  if (selection.compareBoundaryPoints(Range.END_TO_END, part) < 0) {
    part.setEnd(selection.endContainer, selection.endOffset);
  }
  return { text: part.toString(), html: part.cloneContents() };
}
