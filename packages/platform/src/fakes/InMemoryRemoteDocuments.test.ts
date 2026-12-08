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

    const answer = await remote.fetch({ requestId: 'r1', address: ADDRESS, etag: '"v1"', openTabKeys: [] });

    expect(answer).toEqual(GUIDE);
    expect(remote.requests).toEqual([{ requestId: 'r1', address: ADDRESS, etag: '"v1"', openTabKeys: [] }]);
  });

  it('fails a fetch with the canned failure, and as not found without an answer', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, 'certificateProblem');

    const canned = remote.fetch({ requestId: 'r1', address: ADDRESS, openTabKeys: [] });
    const unknown = remote.fetch({
      requestId: 'r2',
      address: 'https://example.org/none.md',
      openTabKeys: [],
    });

    await expect(canned).rejects.toEqual(new RemoteDocumentError('certificateProblem'));
    await expect(unknown).rejects.toEqual(new RemoteDocumentError('notFound'));
    expect(remote.requests).toHaveLength(2);
  });

  it('keeps a held fetch running until it is released', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, GUIDE);
    remote.isHeld = true;

    const fetched = remote.fetch({ requestId: 'r1', address: ADDRESS, openTabKeys: [] });
    remote.release();

    await expect(fetched).resolves.toEqual(GUIDE);
  });

  it('stops a held fetch that is cancelled and ignores an id that is not running', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, GUIDE);
    remote.isHeld = true;
    const fetched = remote.fetch({ requestId: 'r1', address: ADDRESS, openTabKeys: [] });

    await remote.cancel('other');
    await remote.cancel('r1');

    await expect(fetched).rejects.toEqual(new RemoteDocumentError('cancelled'));
  });

  it('refuses a second fetch under the id of one that is still running', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.isHeld = true;
    const request = { requestId: 'r1', address: 'https://example.com/a.md', openTabKeys: [] };
    const first = remote.fetch(request);

    await expect(remote.fetch(request)).rejects.toEqual(new RemoteDocumentError('invalidRequest'));
    await remote.cancel('r1');
    await expect(first).rejects.toEqual(new RemoteDocumentError('cancelled'));
  });

  it('keeps an offline copy of a fetched document, with the image choice of the copy it replaces', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, { ...COPY, outcome: 'fetched', fetchedAtMs: 1_796_200_000_000 });
    remote.copies.set(ADDRESS, { ...COPY, imagesAllowed: true });

    await remote.fetch({ requestId: 'r1', address: ADDRESS, openTabKeys: [] });

    await expect(remote.openCachedCopy(ADDRESS)).resolves.toStrictEqual({
      ...COPY,
      fetchedAtMs: 1_796_200_000_000,
      imagesAllowed: true,
    });
  });

  it('keeps the copy under the web key of the address, which an http address does not have', async () => {
    const remote = new InMemoryRemoteDocuments();
    const fetched = { ...COPY, outcome: 'fetched' as const, fetchedAtMs: 1_796_200_000_000 };
    remote.answers.set('https://Example.ORG:443/docs/guide.md#install', fetched);
    remote.answers.set('http://example.org/plain.md', fetched);

    await remote.fetch({
      requestId: 'r1',
      address: 'https://Example.ORG:443/docs/guide.md#install',
      openTabKeys: [],
    });
    await remote.fetch({ requestId: 'r2', address: 'http://example.org/plain.md', openTabKeys: [] });

    expect([...remote.copies.keys()]).toStrictEqual(['https://example.org/docs/guide.md']);
  });

  it('keeps no copy for a document that did not change', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, GUIDE);

    await remote.fetch({ requestId: 'r1', address: ADDRESS, etag: '"v1"', openTabKeys: [] });

    await expect(remote.openCachedCopy(ADDRESS)).rejects.toEqual(new RemoteCacheError('notStored'));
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

  it('logs every key an offline copy was asked for, found or not', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.copies.set(ADDRESS, COPY);

    await remote.openCachedCopy(ADDRESS);
    await remote.openCachedCopy('https://example.org/gone.md').catch(() => undefined);

    expect(remote.openedCopyKeys).toEqual([ADDRESS, 'https://example.org/gone.md']);
  });

  it('policy on: refuses every fetch but still opens offline copies', async () => {
    const remote = new InMemoryRemoteDocuments();
    remote.answers.set(ADDRESS, GUIDE);
    remote.copies.set(ADDRESS, COPY);
    remote.isTurnedOffByOrganisation = true;

    const fetching = remote.fetch({ requestId: 'r1', address: ADDRESS, openTabKeys: [] });

    await expect(fetching).rejects.toEqual(new RemoteDocumentError('turnedOffByOrganisation'));
    await expect(remote.areTurnedOffByOrganisation()).resolves.toBe(true);
    await expect(remote.openCachedCopy(ADDRESS)).resolves.toEqual(COPY);
  });
});
