import { isRemoteLocation, type DocumentLocation } from '@mdx/platform';
import { canonicalWebKey } from './canonicalWebKey';
import { readableAddressPart } from './readableWebAddress';

function lastPathSegment(webKey: string): string {
  const url = new URL(webKey);
  const segment = url.pathname.split('/').findLast((part) => part !== '') ?? url.hostname;
  return readableAddressPart(segment);
}

/** Where a web document shows: under its web key, named by the address as given; undefined for an unacceptable address. */
export function webDocumentLocation(address: string): DocumentLocation | undefined {
  const canonicalKey = canonicalWebKey(address);
  if (canonicalKey === undefined) return undefined;
  return { canonicalKey, displayPath: address, fileName: lastPathSegment(canonicalKey) };
}

/**
 * A saved web tab as it shows again: named from its key, or by its saved address when that address has
 * the same key; undefined when the saved key is not a web key in its own form.
 */
export function restoredWebLocation(saved: DocumentLocation): DocumentLocation | undefined {
  if (canonicalWebKey(saved.canonicalKey) !== saved.canonicalKey) return undefined;
  const isAddressOfKey = canonicalWebKey(saved.displayPath) === saved.canonicalKey;
  return webDocumentLocation(isAddressOfKey ? saved.displayPath : saved.canonicalKey);
}

/** A saved tab, recent file or favourite as it shows again: a web one rebuilt from its key, any other as saved. */
export function restoredDocumentLocation(saved: DocumentLocation): DocumentLocation | undefined {
  return isRemoteLocation(saved) ? restoredWebLocation(saved) : saved;
}
