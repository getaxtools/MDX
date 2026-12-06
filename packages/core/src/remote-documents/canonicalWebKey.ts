import { toRawAddress } from './hostRewrites';
import { parseWebAddress } from './parseWebAddress';

/** The key that tabs, recent files, favourites and annotations use for a web document; undefined when the text is not an acceptable address. */
export function canonicalWebKey(text: string): string | undefined {
  const result = parseWebAddress(text);
  return result.ok ? toRawAddress(result.address).href : undefined;
}
