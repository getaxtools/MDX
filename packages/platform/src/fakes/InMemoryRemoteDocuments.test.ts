import { describe, expect, it } from 'vitest';
import { RemoteCacheError, RemoteDocumentError, type CachedRemoteDocument } from '../RemoteDocumentsPort';
import { InMemoryRemoteDocuments } from './InMemoryRemoteDocuments';

const ADDRESS = 'https://example.org/docs/guide.md';
const GUIDE = { outcome: 'notModified', etag: '"v1"' } as const;
const COPY: CachedRemoteDocument = {
  finalAddress: ADDRESS,
  text: '# Café',
  encoding: 'UTF-8',
  hasByteOrderMark: false,
  hasDecodingErrors: false,
  lineEnding: 'lf',
  fetchedAtMs: 1_796_119_200_000,
  imagesAllowed: false,
};

describe('InMemoryRemoteDocuments', () => {
  it('answers a fetch with the canned answer of its address and logs the request', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, GUIDE);

    const answer = await remote.fetch({ requestId: 'r1', address: ADDRESS, etag: '"v1"' });

    expect(answer).toEqual(GUIDE);
    expect(remote.requests).toEqual([{ requestId: 'r1', address: ADDRESS, etag: '"v1"' }]);
  });

  it('fails a fetch with the canned failure, and as not found without an answer', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, 'certificateProblem');

    const canned = remote.fetch({ requestId: 'r1', address: ADDRESS });
    const unknown = remote.fetch({ requestId: 'r2', address: 'https://example.org/none.md' });

    await expect(canned).rejects.toEqual(new RemoteDocumentError('certificateProblem'));
    await expect(unknown).rejects.toEqual(new RemoteDocumentError('notFound'));
    expect(remote.requests).toHaveLength(2);
  });

  it('keeps a held fetch running until it is released', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, GUIDE);
    remote.isHeld = true;

    const fetched = remote.fetch({ requestId: 'r1', address: ADDRESS });
    remote.release();

    await expect(fetched).resolves.toEqual(GUIDE);
  });

  it('stops a held fetch that is cancelled and ignores an id that is not running', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, GUIDE);
    remote.isHeld = true;
    const fetched = remote.fetch({ requestId: 'r1', address: ADDRESS });

    await remote.cancel('other');
    await remote.cancel('r1');

    await expect(fetched).rejects.toEqual(new RemoteDocumentError('cancelled'));
  });

  it('refuses a second fetch under the id of one that is still running', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.isHeld = true;
    const request = { requestId: 'r1', address: 'https://example.com/a.md' };
    const first = remote.fetch(request);

    await expect(remote.fetch(request)).rejects.toEqual(new RemoteDocumentError('invalidRequest'));
    await remote.cancel('r1');
    await expect(first).rejects.toEqual(new RemoteDocumentError('cancelled'));
  });

  it('opens, measures and clears its offline copies without a request', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.copies.set(ADDRESS, COPY);

    const opened = await remote.openCachedCopy(ADDRESS);
    const size = await remote.cacheSize();
    const cleared = await remote.clearCache();

    expect(opened).toEqual(COPY);
    expect(size).toEqual({ bytes: 7, copies: 1 });
    expect(cleared).toBe(1);
    await expect(remote.openCachedCopy(ADDRESS)).rejects.toEqual(new RemoteCacheError('notStored'));
    expect(remote.requests).toEqual([]);
  });
});
