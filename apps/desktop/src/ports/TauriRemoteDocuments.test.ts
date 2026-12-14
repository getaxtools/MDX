import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import {
  InMemoryRemoteDocuments,
  RemoteCacheError,
  RemoteDocumentError,
  type RemoteDocumentsPort,
} from '@mdx/platform';
import { afterEach, describe, expect, it } from 'vitest';
import { TauriRemoteDocuments } from './TauriRemoteDocuments';

const ADDRESS = 'https://example.org/docs/guide.md';
const MISSING = 'https://example.org/missing.md';
const DOCUMENT = {
  finalAddress: ADDRESS,
  text: '# Guide',
  encoding: 'UTF-8',
  hasByteOrderMark: false,
  hasDecodingErrors: false,
  lineEnding: 'lf',
} as const;
const FETCHED_AT_MS = 1_796_119_200_000;
const FETCHED = { outcome: 'fetched', ...DOCUMENT, etag: '"v1"', fetchedAtMs: FETCHED_AT_MS } as const;
const COPY = { ...DOCUMENT, fetchedAtMs: FETCHED_AT_MS, imagesAllowed: false };
const OPEN_TABS = ['https://example.org/open.md'];
const SAVED_COPY = String.raw`C:\Users\tester\Documents\guide.md`;

type Arguments = Record<string, unknown>;

function mockCommands(replies: Readonly<Record<string, (args: Arguments) => unknown>>) {
  const calls: { command: string; args: unknown }[] = [];
  mockIPC((command, args) => {
    calls.push({ command, args });
    return replies[command]?.(args as Arguments);
  });
  return calls;
}

/** Throws what a command rejects with: only the code. */
function refuse(code: string): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw { code };
}

/** The commands as the backend answers them: an absent validator is `null`. */
function backendWithOneDocument() {
  let copies = 1;
  mockCommands({
    fetch_remote_document: (args) => {
      const { address } = args.request as { address: string };
      return address === ADDRESS ? { ...FETCHED, lastModified: null } : refuse('notFound');
    },
    cancel_remote_request: () => null,
    open_cached_remote_document: (args) =>
      copies > 0 && args.documentKey === ADDRESS
        ? { ...COPY, etag: null, lastModified: null }
        : refuse('notStored'),
    remote_cache_size: () => ({ bytes: copies * COPY.text.length, copies }),
    clear_remote_cache: () => {
      const cleared = copies;
      copies = 0;
      return cleared;
    },
    are_web_documents_turned_off: () => false,
    save_remote_document_copy: (args) => {
      if (args.documentKey !== ADDRESS) return refuse('notStored');
      return args.fetchedAtMs === FETCHED_AT_MS ? SAVED_COPY : refuse('otherVersionStored');
    },
    allow_remote_images: (args) => (args.documentKey === ADDRESS ? null : refuse('notStored')),
  });
  return new TauriRemoteDocuments();
}

function fakeWithOneDocument() {
  const remote = new InMemoryRemoteDocuments();
  remote.answers.set(ADDRESS, FETCHED);
  remote.copies.set(ADDRESS, COPY);
  remote.copyDestination = SAVED_COPY;
  return remote;
}

/** The same document, on a machine whose organisation blocks web pictures. */
function blockedBackend() {
  const port = backendWithOneDocument();
  mockCommands({
    allow_remote_images: () => refuse('invalidRequest'),
    open_cached_remote_document: () => ({ ...COPY, etag: null, lastModified: null }),
  });
  return port;
}

function blockedFake() {
  const remote = fakeWithOneDocument();
  remote.areImagesBlockedByOrganisation = true;
  return remote;
}

afterEach(() => clearMocks());

describe.each<[string, () => RemoteDocumentsPort, () => RemoteDocumentsPort]>([
  ['InMemoryRemoteDocuments', fakeWithOneDocument, blockedFake],
  ['TauriRemoteDocuments', backendWithOneDocument, blockedBackend],
])('%s as a RemoteDocumentsPort', (_name, createPort, createBlockedPort) => {
  it('answers a fetched document, leaving out the validators the server did not give', async () => {
    const answer = await createPort().fetch({ requestId: 'r1', address: ADDRESS, openTabKeys: OPEN_TABS });

    expect(answer).toStrictEqual(FETCHED);
  });

  it('fails a fetch with a typed error', async () => {
    const fetched = createPort().fetch({ requestId: 'r1', address: MISSING, openTabKeys: [] });

    await expect(fetched).rejects.toEqual(new RemoteDocumentError('notFound'));
  });

  it('ignores cancelling a request that is not running', async () => {
    await expect(createPort().cancel('r9')).resolves.toBeUndefined();
  });

  it('opens an offline copy and reports a missing one as not stored', async () => {
    const port = createPort();

    await expect(port.openCachedCopy(ADDRESS)).resolves.toStrictEqual(COPY);
    await expect(port.openCachedCopy(MISSING)).rejects.toEqual(new RemoteCacheError('notStored'));
  });

  it('saves a copy where the user chose and reports a document without a copy as not stored', async () => {
    const port = createPort();

    await expect(port.saveCopy(ADDRESS, FETCHED_AT_MS)).resolves.toBe(SAVED_COPY);
    await expect(port.saveCopy(MISSING, FETCHED_AT_MS)).rejects.toEqual(new RemoteCacheError('notStored'));
  });

  it('refuses to save a copy of a version other than the one shown', async () => {
    const saving = createPort().saveCopy(ADDRESS, FETCHED_AT_MS + 1);

    await expect(saving).rejects.toEqual(new RemoteCacheError('otherVersionStored'));
  });

  it('lets a stored document show its pictures and reports a document without a copy as not stored', async () => {
    const port = createPort();

    await expect(port.allowImages(ADDRESS)).resolves.toBeUndefined();
    await expect(port.allowImages(MISSING)).rejects.toEqual(new RemoteCacheError('notStored'));
  });

  it('keeps no answer about pictures when the organisation blocks them', async () => {
    const blocked = createBlockedPort();

    await expect(blocked.allowImages(ADDRESS)).rejects.toEqual(new RemoteCacheError('invalidRequest'));

    await expect(blocked.openCachedCopy(ADDRESS)).resolves.toStrictEqual(COPY);
  });

  it('measures and clears the offline copies', async () => {
    const port = createPort();

    await expect(port.cacheSize()).resolves.toEqual({ bytes: 7, copies: 1 });
    await expect(port.clearCache()).resolves.toBe(1);
    await expect(port.cacheSize()).resolves.toEqual({ bytes: 0, copies: 0 });
  });

  it('answers that web documents are allowed when no policy turns them off', async () => {
    await expect(createPort().areTurnedOffByOrganisation()).resolves.toBe(false);
  });
});

describe('TauriRemoteDocuments', () => {
  it('sends each call as its command with its arguments', async () => {
    const calls = mockCommands({
      fetch_remote_document: () => ({ outcome: 'notModified', etag: '"v1"', lastModified: null }),
      open_cached_remote_document: () => ({ ...COPY, etag: null, lastModified: null }),
    });
    const remote = new TauriRemoteDocuments();

    await remote.fetch({ requestId: 'r1', address: ADDRESS, openTabKeys: OPEN_TABS });
    await remote.cancel('r1');
    await remote.openCachedCopy(ADDRESS);
    await remote.cacheSize();
    await remote.clearCache();
    await remote.saveCopy(ADDRESS, FETCHED_AT_MS);

    expect(calls).toStrictEqual([
      {
        command: 'fetch_remote_document',
        args: {
          request: {
            requestId: 'r1',
            address: ADDRESS,
            etag: null,
            lastModified: null,
            openTabKeys: OPEN_TABS,
          },
        },
      },
      { command: 'cancel_remote_request', args: { requestId: 'r1' } },
      { command: 'open_cached_remote_document', args: { documentKey: ADDRESS } },
      { command: 'remote_cache_size', args: {} },
      { command: 'clear_remote_cache', args: {} },
      { command: 'save_remote_document_copy', args: { documentKey: ADDRESS, fetchedAtMs: FETCHED_AT_MS } },
    ]);
  });

  it('answers a cancelled save as no copy', async () => {
    mockCommands({ save_remote_document_copy: () => null });

    await expect(new TauriRemoteDocuments().saveCopy(ADDRESS, FETCHED_AT_MS)).resolves.toBeUndefined();
  });

  it('sends the validators of a refresh and nothing the command does not know', async () => {
    const calls = mockCommands({
      fetch_remote_document: () => ({ outcome: 'notModified', etag: null, lastModified: 'Tue' }),
    });
    const request = {
      requestId: 'r1',
      address: ADDRESS,
      etag: '"v1"',
      lastModified: 'Mon',
      openTabKeys: [],
      text: '# A',
    };

    const answer = await new TauriRemoteDocuments().fetch(request);

    expect(answer).toStrictEqual({ outcome: 'notModified', lastModified: 'Tue' });
    expect(calls[0]?.args).toStrictEqual({
      request: { requestId: 'r1', address: ADDRESS, etag: '"v1"', lastModified: 'Mon', openTabKeys: [] },
    });
  });

  it('reports a fetch the organisation turned off under its own code', async () => {
    mockIPC(() => refuse('turnedOffByOrganisation'));
    const remote = new TauriRemoteDocuments();

    const fetching = remote.fetch({ requestId: 'r1', address: ADDRESS, openTabKeys: OPEN_TABS });

    await expect(fetching).rejects.toEqual(new RemoteDocumentError('turnedOffByOrganisation'));
  });

  it('reports a rejection without a known code as the failure of its kind', async () => {
    mockIPC(() => refuse('somethingNew'));
    const remote = new TauriRemoteDocuments();

    await expect(remote.fetch({ requestId: 'r1', address: ADDRESS, openTabKeys: OPEN_TABS })).rejects.toEqual(
      new RemoteDocumentError('invalidRequest'),
    );
    await expect(remote.cancel('r1')).rejects.toEqual(new RemoteDocumentError('invalidRequest'));
    await expect(remote.cacheSize()).rejects.toEqual(new RemoteCacheError('storageUnavailable'));
  });

  it.each<[string, () => unknown]>([
    ['turned off', () => true],
    ['an answer that is not a yes or no', () => 'false'],
    ['no answer', () => null],
    ['a refusal', () => refuse('somethingNew')],
  ])('policy on: treats %s as web documents turned off', async (_answer, reply) => {
    mockCommands({ are_web_documents_turned_off: reply });

    await expect(new TauriRemoteDocuments().areTurnedOffByOrganisation()).resolves.toBe(true);
  });
});
