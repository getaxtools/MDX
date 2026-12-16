import createDOMPurify from 'dompurify';
import { HEADING_ID_PREFIX } from '../plugins/headingAnchorsPlugin';
import { SOURCE_LINE_ATTRIBUTE } from '../plugins/sourceLinesPlugin';
import { REMOTE_URL } from './remoteUrl';

export type ResourceUrlResolver = (relativeUrl: string) => string | undefined;

export type LinkKind = 'external' | 'anchor' | 'document';

const FORBIDDEN_TAGS = [
  'style',
  'form',
  'button',
  'select',
  'option',
  'textarea',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'base',
  'link',
  'meta',
  'dialog',
  'template',
  'svg',
  'math',
  'video',
  'audio',
  'source',
  'track',
  'picture',
];
const FORBIDDEN_ATTRIBUTES = ['style', 'target', 'srcset', 'formaction', 'ping', 'background'];
const EXTERNAL_LINK = /^(https?:|mailto:)/i;
const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i;
const LINE_NUMBER = /^\d{1,9}$/;

const SELF_CHECK_HTML = '<p>safe</p><script>unsafe()</script><img src="x.png" onerror="unsafe()">';

export class UnsafeSanitizerEnvironmentError extends Error {
  constructor() {
    super('The HTML sanitizer does not work correctly in this environment; refusing to render.');
    this.name = 'UnsafeSanitizerEnvironmentError';
  }
}

export type BrowserWindow = Window & typeof globalThis;

export interface SanitizeOptions {
  /** Keeps the source line markers the renderer put on blocks, for a preview beside the editor. */
  readonly keepSourceLines?: boolean;
  /**
   * The HTML is a part of a document whose body has begun, so an element such as `<meta>` at its
   * start stays where it is, as it would in the whole document, instead of moving to the head.
   */
  readonly continuesBody?: boolean;
  /** The reader allowed this document to load images from the web, so their addresses are resolved. */
  readonly loadRemoteImages?: boolean | undefined;
}

export interface SanitizedHtml {
  readonly html: string;
  /** How many images this HTML carried that came from the web and were held back. */
  readonly blockedImageCount: number;
}

export type HtmlSanitizer = (
  html: string,
  resolveResourceUrl?: ResourceUrlResolver,
  options?: SanitizeOptions,
) => string;

export type CountingHtmlSanitizer = (
  html: string,
  resolveResourceUrl?: ResourceUrlResolver,
  options?: SanitizeOptions,
) => SanitizedHtml;

export function createHtmlSanitizer(window: BrowserWindow): HtmlSanitizer {
  const sanitize = createCountingHtmlSanitizer(window);
  return (html, resolveResourceUrl, options) => sanitize(html, resolveResourceUrl, options).html;
}

/**
 * The same sanitizer, reporting what it held back. The count comes from the elements it decided
 * about, so no reading of the text can disagree with what the reader is shown.
 */
export function createCountingHtmlSanitizer(window: BrowserWindow): CountingHtmlSanitizer {
  const purifier = createDOMPurify(window);
  // Some DOM implementations report support but let scripts through; fail closed instead of rendering unsafely.
  assertSanitizerWorks(purifier.sanitize(SELF_CHECK_HTML));
  return (html, resolveResourceUrl, options = {}) => {
    const fragment = purifier.sanitize(html, {
      FORBID_TAGS: FORBIDDEN_TAGS,
      FORBID_ATTR: FORBIDDEN_ATTRIBUTES,
      ALLOW_DATA_ATTR: false,
      ADD_ATTR: options.keepSourceLines === true ? [SOURCE_LINE_ATTRIBUTE] : [],
      RETURN_DOM_FRAGMENT: true,
      FORCE_BODY: options.continuesBody === true,
    }) as DocumentFragment | null;
    if (!fragment) return { html: '', blockedImageCount: 0 };
    keepOnlyLineNumbersAsSourceLines(fragment);
    keepOnlyPrefixedIds(fragment);
    keepOnlyDisabledCheckboxes(fragment);
    classifyLinks(fragment);
    const blockedImageCount = resolveImages(fragment, resolveResourceUrl, options.loadRemoteImages === true);
    const container = window.document.createElement('div');
    container.append(fragment);
    return { html: container.innerHTML, blockedImageCount };
  };
}

function assertSanitizerWorks(sanitizedSelfCheck: string): void {
  const isSafe = sanitizedSelfCheck.includes('<p>safe</p>') && !/script|onerror/i.test(sanitizedSelfCheck);
  if (!isSafe) throw new UnsafeSanitizerEnvironmentError();
}

// Raw HTML in a document may carry the same attribute; only plain line numbers are trusted.
function keepOnlyLineNumbersAsSourceLines(fragment: DocumentFragment): void {
  for (const element of fragment.querySelectorAll(`[${SOURCE_LINE_ATTRIBUTE}]`)) {
    if (!LINE_NUMBER.test(String(element.getAttribute(SOURCE_LINE_ATTRIBUTE)))) {
      element.removeAttribute(SOURCE_LINE_ATTRIBUTE);
    }
  }
}

function keepOnlyPrefixedIds(fragment: DocumentFragment): void {
  for (const element of fragment.querySelectorAll('[name]')) element.removeAttribute('name');
  for (const element of fragment.querySelectorAll('[id]')) {
    if (!element.id.startsWith(HEADING_ID_PREFIX)) element.removeAttribute('id');
  }
}

function keepOnlyDisabledCheckboxes(fragment: DocumentFragment): void {
  for (const input of fragment.querySelectorAll('input')) {
    if (input.getAttribute('type')?.toLowerCase() === 'checkbox') input.setAttribute('disabled', '');
    else input.remove();
  }
}

function classifyLinks(fragment: DocumentFragment): void {
  for (const link of fragment.querySelectorAll('a')) {
    const href = link.getAttribute('href');
    if (href === null) continue;
    const kind = linkKindOf(href);
    if (!kind) {
      link.removeAttribute('href');
      continue;
    }
    link.setAttribute('data-mdx-link', kind);
    if (kind === 'external') link.setAttribute('rel', 'noopener noreferrer');
  }
}

/** How the preview treats a link's address; undefined for an address it refuses to open. */
export function linkKindOf(href: string): LinkKind | undefined {
  if (EXTERNAL_LINK.test(href)) return 'external';
  if (href.startsWith('#')) return 'anchor';
  if (REMOTE_URL.test(href) || HAS_SCHEME.test(href)) return undefined;
  return 'document';
}

function resolveImages(
  fragment: DocumentFragment,
  resolveResourceUrl: ResourceUrlResolver | undefined,
  loadRemoteImages: boolean,
): number {
  let blockedImageCount = 0;
  for (const image of fragment.querySelectorAll('img')) {
    const source = image.getAttribute('src');
    if (source === null || source.startsWith('data:image/')) continue;
    image.removeAttribute('src');
    const isRemote = REMOTE_URL.test(source);
    if (isRemote && !loadRemoteImages) {
      image.setAttribute('data-mdx-blocked-src', source);
      blockedImageCount += 1;
      continue;
    }
    const resolvedSource = !isRemote && HAS_SCHEME.test(source) ? undefined : resolveResourceUrl?.(source);
    if (resolvedSource) image.setAttribute('src', resolvedSource);
  }
  return blockedImageCount;
}
