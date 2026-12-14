import { hasEncodedDotSegment, hasUnsafeCharacters } from './hostileAddressChecks';
import { parseWebAddress } from './parseWebAddress';
import { relativeAddressText } from './relativeAddressText';
import { textBefore } from './textBefore';

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function absoluteTextOf(documentKey: string, source: string): string | undefined {
  if (SCHEME.test(source)) return source;
  if (source.startsWith('//')) return `https:${source}`;
  if (hasEncodedDotSegment(textBefore(source, '?'))) return undefined;
  const base = parseWebAddress(documentKey);
  return base.ok ? relativeAddressText(base.address, source) : undefined;
}

/**
 * The address of a picture in a web document, or undefined when the app may not fetch it. A
 * reference is resolved against the document's own address here, because the desktop asks for a
 * picture by its full address and refuses anything else.
 */
export function resolveWebImage(documentKey: string, source: string): string | undefined {
  const reference = textBefore(source.trim(), '#');
  if (reference === '' || hasUnsafeCharacters(reference)) return undefined;
  const absolute = absoluteTextOf(documentKey, reference);
  if (absolute === undefined) return undefined;
  const picture = parseWebAddress(absolute);
  return picture.ok ? picture.address.href : undefined;
}
