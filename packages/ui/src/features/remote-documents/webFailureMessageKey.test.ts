import { englishCatalog } from '@mdx/i18n';
import {
  REMOTE_CACHE_FAILURES,
  REMOTE_DOCUMENT_FAILURES,
  RemoteCacheError,
  RemoteDocumentError,
} from '@mdx/platform';
import { describe, expect, it } from 'vitest';
import { checkWebAddress } from './webAddressEntry';
import { webFailureMessageKey } from './webFailureMessageKey';

describe('webFailureMessageKey', () => {
  it.each(REMOTE_DOCUMENT_FAILURES)('names a catalog message for the fetch failure %s', (failure) => {
    const key = webFailureMessageKey(new RemoteDocumentError(failure));

    expect(key).toBe(`errors.remote.${failure}`);
    expect(englishCatalog).toHaveProperty([key]);
  });

  it.each(REMOTE_CACHE_FAILURES)('names a catalog message for the offline copy failure %s', (failure) => {
    const key = webFailureMessageKey(new RemoteCacheError(failure));

    expect(key).toBe(`errors.remoteCache.${failure}`);
    expect(englishCatalog).toHaveProperty([key]);
  });

  it('gives any other error one plain message without its text', () => {
    const key = webFailureMessageKey(new Error('os error 10061 on a private path'));

    expect(key).toBe('errors.remote.unexpected');
    expect(englishCatalog).toHaveProperty([key]);
  });

  it.each([
    ['', 'openWebAddress.empty'],
    [`https://example.org/${'a'.repeat(2048)}`, 'errors.remote.addressTooLong'],
    ['http://example.org/a.md', 'errors.remote.notHttps'],
    ['https://user:secret@example.org/a.md', 'errors.remote.hasUserInfo'],
    ['https://bücher.example/a.md', 'errors.remote.internationalHost'],
    ['https://127.0.0.1:8443/notes.md', 'errors.remote.ipAddressHost'],
    ['https://example.org/a b.md', 'errors.remote.invalidAddress'],
    ['https://example.org/../a.md', 'errors.remote.invalidAddress'],
    ['https://exa_mple.org/a.md', 'errors.remote.invalidAddress'],
  ])('names a catalog message for the refused address "%s"', (address, problemKey) => {
    expect(checkWebAddress(address)).toEqual({ isOpenable: false, problemKey });
    expect(englishCatalog).toHaveProperty([problemKey]);
  });
});
