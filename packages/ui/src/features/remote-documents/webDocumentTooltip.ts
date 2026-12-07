import { readableWebAddress, webAddressParts } from '@mdx/core';
import type { Translator } from '@mdx/i18n';
import type { DocumentLocation } from '@mdx/platform';

export function webDocumentTooltip(location: DocumentLocation, translator: Translator): string {
  const address = readableWebAddress(location.canonicalKey) ?? location.canonicalKey;
  const host = webAddressParts(location.canonicalKey)?.host ?? '';
  return translator.translate('webDocument.tooltip', { address, host });
}
