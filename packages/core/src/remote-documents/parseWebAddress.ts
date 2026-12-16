import { hasBrokenPercentSign, hasDotSegment, hasUnsafeCharacters } from './hostileAddressChecks';
import { textBefore } from './textBefore';

export const MAX_WEB_ADDRESS_LENGTH = 2048;

export interface WebAddress {
  /** The address without its fragment, normalised. */
  readonly href: string;
  readonly hostname: string;
  /** The host with its port, left out when it is the default one. */
  readonly host: string;
  readonly path: string;
  /** Empty or starting with "?". */
  readonly query: string;
}

export type WebAddressRefusal =
  | 'empty'
  | 'tooLong'
  | 'notHttps'
  | 'hasUserInfo'
  | 'internationalHost'
  | 'ipAddressHost'
  | 'unsafeCharacters'
  | 'dotSegments'
  | 'invalidAddress';

export type WebAddressResult =
  | { readonly ok: true; readonly address: WebAddress }
  | { readonly ok: false; readonly reason: WebAddressRefusal };

const HTTPS_PREFIX = /^https:\/\//i;
const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const SCHEME_WITH_SLASHES_LENGTH = 'https://'.length;
const AUTHORITY_END = /[/?#]/;
const PORT = /^\d{1,5}$/;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const NON_ASCII = /[^ -~]/;
const NUMERIC_LABEL = /^(?:\d+|0x[0-9a-f]*)$/i;
const ENCODED_BYTE = /%[0-9a-f]{2}/gi;
const MAX_HOST_LENGTH = 253;

function refuse(reason: WebAddressRefusal): WebAddressResult {
  return { ok: false, reason };
}

function refusalOfText(text: string): WebAddressRefusal | undefined {
  if (text === '') return 'empty';
  if (text.length > MAX_WEB_ADDRESS_LENGTH) return 'tooLong';
  if (!HTTPS_PREFIX.test(text))
    return SCHEME.exec(text)?.[1]?.toLowerCase() === 'https' ? 'invalidAddress' : 'notHttps';
  return hasUnsafeCharacters(text) ? 'unsafeCharacters' : undefined;
}

function refusalOfHostname(hostname: string): WebAddressRefusal | undefined {
  const labels = hostname.split('.');
  if (hostname.length > MAX_HOST_LENGTH || !labels.every((label) => DNS_LABEL.test(label)))
    return 'invalidAddress';
  if (NUMERIC_LABEL.test(hostname.slice(hostname.lastIndexOf('.') + 1))) return 'ipAddressHost';
  return labels.some((label) => label.toLowerCase().startsWith('xn--')) ? 'internationalHost' : undefined;
}

function refusalOfAuthority(authority: string): WebAddressRefusal | undefined {
  if (authority.includes('@')) return 'hasUserInfo';
  if (authority.startsWith('[')) return 'ipAddressHost';
  if (NON_ASCII.test(authority)) return 'internationalHost';
  const portStart = authority.indexOf(':');
  const port = portStart === -1 ? undefined : authority.slice(portStart + 1);
  if (port !== undefined && (!PORT.test(port) || Number(port) === 0)) return 'invalidAddress';
  return refusalOfHostname(textBefore(authority, ':').toLowerCase());
}

function hasDotSegmentInFileOption(path: string, query: string): boolean {
  const isRepositoryFile = path.endsWith('/items') || path.split('/').includes('_git');
  const filePath = isRepositoryFile ? new URLSearchParams(query).get('path') : null;
  return filePath !== null && hasDotSegment(filePath);
}

function refusalOfPathAndQuery(pathAndQuery: string): WebAddressRefusal | undefined {
  if (hasBrokenPercentSign(pathAndQuery)) return 'invalidAddress';
  const path = textBefore(pathAndQuery, '?');
  return hasDotSegment(path) || hasDotSegmentInFileOption(path, pathAndQuery.slice(path.length))
    ? 'dotSegments'
    : undefined;
}

function upperCaseEscapes(text: string): string {
  return text.replace(ENCODED_BYTE, (escape) => escape.toUpperCase());
}

function normalised(url: URL): WebAddress {
  const path = upperCaseEscapes(url.pathname);
  const query = upperCaseEscapes(url.search.replaceAll('`', '%60'));
  const host = url.host;
  return { href: `https://${host}${path}${query}`, hostname: url.hostname, host, path, query };
}

/**
 * Whether a text is an address the app may fetch. Local network hosts are not refused here; that is
 * the job of the address policy next to the network code.
 */
export function parseWebAddress(text: string): WebAddressResult {
  const trimmed = text.trim();
  const textRefusal = refusalOfText(trimmed);
  if (textRefusal) return refuse(textRefusal);

  const withoutScheme = trimmed.slice(SCHEME_WITH_SLASHES_LENGTH);
  const authorityLength = withoutScheme.search(AUTHORITY_END);
  const authority = authorityLength === -1 ? withoutScheme : withoutScheme.slice(0, authorityLength);
  const authorityRefusal = refusalOfAuthority(authority);
  if (authorityRefusal) return refuse(authorityRefusal);

  const afterAuthority = authorityLength === -1 ? '' : withoutScheme.slice(authorityLength);
  const pathAndQuery = textBefore(afterAuthority, '#');
  const pathRefusal = refusalOfPathAndQuery(pathAndQuery);
  if (pathRefusal) return refuse(pathRefusal);

  const rebuilt = `https://${authority.toLowerCase()}${pathAndQuery}`;
  if (!URL.canParse(rebuilt)) return refuse('invalidAddress');
  const address = normalised(new URL(rebuilt));
  return address.href.length > MAX_WEB_ADDRESS_LENGTH ? refuse('tooLong') : { ok: true, address };
}
