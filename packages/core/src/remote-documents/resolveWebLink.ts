import { canonicalWebKey } from './canonicalWebKey';
import { hasEncodedDotSegment, hasUnsafeCharacters } from './hostileAddressChecks';
import { toPageAddress, toRawAddress } from './hostRewrites';
import { isMarkdownAddress } from './isMarkdownAddress';
import { parseWebAddress, type WebAddress, type WebAddressRefusal } from './parseWebAddress';
import { relativeAddressText } from './relativeAddressText';
import { textBefore } from './textBefore';

export type WebLinkRefusal = WebAddressRefusal | 'invalidDocumentKey';

export type WebLinkTarget =
  | { readonly kind: 'webDocument'; readonly key: string; readonly fragment: string }
  | { readonly kind: 'browser'; readonly address: string }
  | { readonly kind: 'anchor'; readonly fragment: string }
  | { readonly kind: 'refused'; readonly reason: WebLinkRefusal };

type AbsoluteText = { readonly text: string } | { readonly reason: WebLinkRefusal };

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function refused(reason: WebLinkRefusal): WebLinkTarget {
  return { kind: 'refused', reason };
}

function absoluteTextOf(documentKey: string, link: string): AbsoluteText {
  if (SCHEME.test(link)) return { text: link };
  if (link.startsWith('//')) return { text: `https:${link}` };
  if (hasEncodedDotSegment(textBefore(link, '?'))) return { reason: 'dotSegments' };
  const base = parseWebAddress(documentKey);
  if (!base.ok) return { reason: 'invalidDocumentKey' };
  const text = relativeAddressText(base.address, link);
  return text === undefined ? { reason: 'invalidAddress' } : { text };
}

function withFragment(href: string, fragment: string): string {
  if (fragment === '') return href;
  const url = new URL(href);
  url.hash = fragment;
  return url.href;
}

function targetOf(documentKey: string, address: WebAddress, fragment: string): WebLinkTarget {
  const raw = toRawAddress(address);
  if (fragment !== '' && raw.href === canonicalWebKey(documentKey)) return { kind: 'anchor', fragment };
  if (isMarkdownAddress(raw)) return { kind: 'webDocument', key: raw.href, fragment };
  const page = toPageAddress(raw) ?? address;
  return { kind: 'browser', address: withFragment(page.href, fragment) };
}

/**
 * Decides what a link in a web document opens: another web document, the default browser (on the
 * web page of the file where the host has one), or a place in the same document. The fragment of
 * a web document or an anchor is returned as written, so a consumer must treat it as text only.
 */
export function resolveWebLink(documentKey: string, href: string): WebLinkTarget {
  const link = href.trim();
  if (link === '') return refused('empty');
  if (hasUnsafeCharacters(link)) return refused('unsafeCharacters');
  if (link.startsWith('#')) return { kind: 'anchor', fragment: link.slice(1) };

  const target = textBefore(link, '#');
  const fragment = link.slice(target.length + 1);
  const absolute = absoluteTextOf(documentKey, target);
  if ('reason' in absolute) return refused(absolute.reason);

  const parsed = parseWebAddress(absolute.text);
  return parsed.ok ? targetOf(documentKey, parsed.address, fragment) : refused(parsed.reason);
}
