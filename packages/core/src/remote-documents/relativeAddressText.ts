import { encodedQuery } from './hostRules';
import { toPageAddress } from './hostRewrites';
import type { WebAddress } from './parseWebAddress';

const PLACEHOLDER_ORIGIN = 'https://placeholder.invalid';

function decodedOrSame(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** An items address holds its file in a `path` option, so a relative link is resolved against that file. */
function relativeToItemsFile(base: WebAddress, link: string): string | undefined {
  const page = toPageAddress(base);
  const options = new URLSearchParams(page?.query);
  const filePath = options.get('path');
  if (!page || filePath === null || !URL.canParse(link, `${PLACEHOLDER_ORIGIN}${filePath}`)) return undefined;
  const resolvedPath = decodedOrSame(new URL(link, `${PLACEHOLDER_ORIGIN}${filePath}`).pathname);
  const pairs = [...options].map(([name, value]): [string, string] => [
    name,
    name === 'path' ? resolvedPath : value,
  ]);
  return `https://${page.host}${page.path}${encodedQuery(pairs)}`;
}

/** The absolute text of a relative link, or undefined when it cannot be resolved against the document. */
export function relativeAddressText(base: WebAddress, link: string): string | undefined {
  const inItemsFile = relativeToItemsFile(base, link);
  if (inItemsFile) return inItemsFile;
  return URL.canParse(link, base.href) ? new URL(link, base.href).href : undefined;
}
