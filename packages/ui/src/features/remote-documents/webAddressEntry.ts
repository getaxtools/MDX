import { parseWebAddress, toRawAddress, type WebAddressRefusal } from '@mdx/core';
import type { MessageKey } from '@mdx/i18n';

export type WebAddressEntry =
  | { readonly isOpenable: true; readonly fetchedAddress: string }
  | { readonly isOpenable: false; readonly problemKey: MessageKey };

const PROBLEMS_BY_REFUSAL: Record<WebAddressRefusal, MessageKey> = {
  empty: 'openWebAddress.empty',
  tooLong: 'errors.remote.addressTooLong',
  notHttps: 'errors.remote.notHttps',
  hasUserInfo: 'errors.remote.hasUserInfo',
  internationalHost: 'errors.remote.internationalHost',
  ipAddressHost: 'errors.remote.ipAddressHost',
  unsafeCharacters: 'errors.remote.invalidAddress',
  dotSegments: 'errors.remote.invalidAddress',
  invalidAddress: 'errors.remote.invalidAddress',
};

/** Whether typed text can be opened, and then the address of the file that will be fetched for it. */
export function checkWebAddress(text: string): WebAddressEntry {
  const parsed = parseWebAddress(text);
  if (!parsed.ok) return { isOpenable: false, problemKey: PROBLEMS_BY_REFUSAL[parsed.reason] };
  return { isOpenable: true, fetchedAddress: toRawAddress(parsed.address).href };
}
