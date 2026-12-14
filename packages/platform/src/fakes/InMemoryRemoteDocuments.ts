import {
  RemoteCacheError,
  RemoteDocumentError,
  type CachedRemoteDocument,
  type RemoteCacheSize,
  type RemoteDocumentAnswer,
  type RemoteDocumentText,
  type RemoteDocumentFailure,
  type RemoteDocumentRequest,
  type RemoteDocumentsPort,
} from '../RemoteDocumentsPort';

/** Web documents without a network: canned answers by address, and a log of every request. */
export class InMemoryRemoteDocuments implements RemoteDocumentsPort {
  /** An address without an answer is not found. */
  readonly answers = new Map<string, RemoteDocumentAnswer | RemoteDocumentFailure>();
  /** Offline copies by document key; a fetched answer adds one under the web key of its address. */
  readonly copies = new Map<string, CachedRemoteDocument>();
  readonly requests: RemoteDocumentRequest[] = [];
  /** Every key an offline copy was asked for, found or not. */
  readonly openedCopyKeys: string[] = [];
  /** While held, fetches wait until `release` or `cancel`, as a slow site would make them. */
  isHeld = false;
  /** Where the user saves a copy; `undefined` cancels the save. */
  copyDestination: string | undefined = String.raw`C:\Copies\document.md`;
  /** Every copy saved, with the text it was saved with. */
  readonly savedCopies: { readonly documentKey: string; readonly path: string; readonly text: string }[] = [];
  /** Set as the organisation's policy would: every fetch is refused, offline copies still open. */
  isTurnedOffByOrganisation = false;
  /** The separate policy that blocks web pictures: consent is refused, documents still open. */
  areImagesBlockedByOrganisation = false;
  private readonly running = new Map<string, (isCancelled: boolean) => void>();

  async fetch(request: RemoteDocumentRequest): Promise<RemoteDocumentAnswer> {
    this.requests.push(request);
    if (this.isTurnedOffByOrganisation) throw new RemoteDocumentError('turnedOffByOrganisation');
    if (this.running.has(request.requestId)) throw new RemoteDocumentError('invalidRequest');
    if (this.isHeld && (await this.isCancelledWhileHeld(request.requestId))) {
      throw new RemoteDocumentError('cancelled');
    }
    const answer = this.answers.get(request.address) ?? 'notFound';
    if (typeof answer === 'string') throw new RemoteDocumentError(answer);
    const documentKey = webKeyOf(request.address);
    if (answer.outcome === 'fetched' && documentKey) this.keepCopy(documentKey, answer);
    return answer;
  }

  cancel(requestId: string): Promise<void> {
    this.finish(requestId, true);
    return Promise.resolve();
  }

  release(): void {
    this.isHeld = false;
    for (const requestId of [...this.running.keys()]) this.finish(requestId, false);
  }

  openCachedCopy(documentKey: string): Promise<CachedRemoteDocument> {
    this.openedCopyKeys.push(documentKey);
    const copy = this.copies.get(documentKey);
    return copy ? Promise.resolve(copy) : Promise.reject(new RemoteCacheError('notStored'));
  }

  cacheSize(): Promise<RemoteCacheSize> {
    const encoder = new TextEncoder();
    const bytes = [...this.copies.values()].reduce(
      (total, copy) => total + encoder.encode(copy.text).length,
      0,
    );
    return Promise.resolve({ bytes, copies: this.copies.size });
  }

  clearCache(): Promise<number> {
    const cleared = this.copies.size;
    this.copies.clear();
    return Promise.resolve(cleared);
  }

  saveCopy(documentKey: string, fetchedAtMs: number): Promise<string | undefined> {
    const copy = this.copies.get(documentKey);
    if (!copy) return Promise.reject(new RemoteCacheError('notStored'));
    if (copy.fetchedAtMs !== fetchedAtMs) return Promise.reject(new RemoteCacheError('otherVersionStored'));
    const path = this.copyDestination;
    if (path !== undefined) this.savedCopies.push({ documentKey, path, text: copy.text });
    return Promise.resolve(path);
  }

  areTurnedOffByOrganisation(): Promise<boolean> {
    return Promise.resolve(this.isTurnedOffByOrganisation);
  }

  allowImages(documentKey: string): Promise<void> {
    if (this.areImagesBlockedByOrganisation) return Promise.reject(new RemoteCacheError('invalidRequest'));
    const copy = this.copies.get(documentKey);
    if (!copy) return Promise.reject(new RemoteCacheError('notStored'));
    this.copies.set(documentKey, { ...copy, imagesAllowed: true });
    return Promise.resolve();
  }

  private keepCopy(documentKey: string, document: RemoteDocumentText & { fetchedAtMs: number }): void {
    this.copies.set(documentKey, {
      finalAddress: document.finalAddress,
      text: document.text,
      encoding: document.encoding,
      hasByteOrderMark: document.hasByteOrderMark,
      hasDecodingErrors: document.hasDecodingErrors,
      lineEnding: document.lineEnding,
      ...(document.etag === undefined ? {} : { etag: document.etag }),
      ...(document.lastModified === undefined ? {} : { lastModified: document.lastModified }),
      fetchedAtMs: document.fetchedAtMs,
      imagesAllowed: this.copies.get(documentKey)?.imagesAllowed ?? false,
    });
  }

  private isCancelledWhileHeld(requestId: string): Promise<boolean> {
    return new Promise((resolve) => this.running.set(requestId, resolve));
  }

  private finish(requestId: string, isCancelled: boolean): void {
    this.running.get(requestId)?.(isCancelled);
    this.running.delete(requestId);
  }
}

/** The key the desktop app keeps a copy under: https only, without the fragment. */
function webKeyOf(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  if (url.protocol !== 'https:') return undefined;
  url.hash = '';
  return url.href;
}
