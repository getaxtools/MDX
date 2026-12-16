import { isAzureHostname } from './hostRules';
import type { WebAddress } from './parseWebAddress';

const MARKDOWN_EXTENSION = /\.(md|markdown|mdown|mkd|mdx)$/i;

/** Whether the address names a Markdown file, by its path or, for an Azure DevOps items address, by its `path` option. */
export function isMarkdownAddress(address: WebAddress): boolean {
  const isItemsAddress = isAzureHostname(address.hostname) && address.path.endsWith('/items');
  const itemsPath = isItemsAddress ? (new URLSearchParams(address.query).get('path') ?? '') : '';
  return MARKDOWN_EXTENSION.test(address.path) || MARKDOWN_EXTENSION.test(itemsPath);
}
