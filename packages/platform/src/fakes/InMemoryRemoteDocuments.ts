import {
  RemoteCacheError,
  RemoteDocumentError,
  type CachedRemoteDocument,
  type RemoteCacheSize,
  type RemoteDocumentAnswer,
  type RemoteDocumentFailure,
  type RemoteDocumentRequest,
  type RemoteDocumentsPort,
} from '../RemoteDocumentsPort';

/** Web documents without a network: canned answers by address, and a log of every request. */
export class InMemoryRemoteDocuments implements RemoteDocumentsPort {
  /** An address without an answer is not found. */
  readonly answers = new Map<string, RemoteDocumentAnswer | RemoteDocumentFailure>();
  /** Offline copies by document key; a fetch does not add one. */
  readonly copies = new Map<string, CachedRemoteDocument>();
  readonly requests: RemoteDocumentRequest[] = [];
  /** While held, fetches wait until `release` or `cancel`, as a slow site would make them. */
  isHeld = false;
  private readonly running = new Map<string, (isCancelled: boolean) => void>();

  async fetch(request: RemoteDocumentRequest): Promise<RemoteDocumentAnswer> {
    this.requests.push(request);
    if (this.running.has(request.requestId)) throw new RemoteDocumentError('invalidRequest');
    if (this.isHeld && (await this.isCancelledWhileHeld(request.requestId))) {
      throw new RemoteDocumentError('cancelled');
    }
    const answer = this.answers.get(request.address) ?? 'notFound';
    if (typeof answer === 'string') throw new RemoteDocumentError(answer);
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

  private isCancelledWhileHeld(requestId: string): Promise<boolean> {
    return new Promise((resolve) => this.running.set(requestId, resolve));
  }

  private finish(requestId: string, isCancelled: boolean): void {
    this.running.get(requestId)?.(isCancelled);
    this.running.delete(requestId);
  }
}
