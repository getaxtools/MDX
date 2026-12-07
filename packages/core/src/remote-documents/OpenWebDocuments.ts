import {
  RemoteCacheError,
  RemoteDocumentError,
  type CachedRemoteDocument,
  type DocumentLocation,
  type OpenedDocument,
  type RemoteCacheFailure,
  type RemoteDocumentText,
  type RemoteDocumentsPort,
} from '@mdx/platform';

/** What a web tab shows: its document with the time it was fetched, or why its offline copy is missing. */
export type WebDocumentStatus =
  | { readonly state: 'shown'; readonly fetchedAtMs: number; readonly finalAddress: string }
  | { readonly state: 'missingCopy'; readonly failure: RemoteCacheFailure };

export interface WebDocumentFetch {
  readonly location: DocumentLocation;
  readonly requestId: string;
  readonly openTabKeys: readonly string[];
}

type FetchedText = RemoteDocumentText & { readonly fetchedAtMs: number };

type CachedCopyOutcome =
  | { readonly document: OpenedDocument; readonly copy: CachedRemoteDocument }
  | { readonly canonicalKey: string; readonly failure: RemoteCacheFailure };

interface ShownWebDocument {
  readonly document: OpenedDocument;
  readonly fetchedAtMs: number;
  readonly finalAddress: string;
}

function openedDocumentOf(location: DocumentLocation, fetched: FetchedText): OpenedDocument {
  return {
    location,
    text: fetched.text,
    encoding: fetched.encoding,
    hasByteOrderMark: fetched.hasByteOrderMark,
    hasDecodingErrors: fetched.hasDecodingErrors,
    lineEnding: fetched.lineEnding,
    modifiedAtMs: fetched.fetchedAtMs,
  };
}

/**
 * The web documents open in tabs, held in memory while their tabs are open. They are fetched only on
 * request; otherwise only their offline copies are read.
 */
export class OpenWebDocuments {
  private readonly shown = new Map<string, ShownWebDocument>();
  private readonly missingCopies = new Map<string, RemoteCacheFailure>();
  private readonly pendingReads = new Map<string, Promise<void>>();
  /** Raised for a key each time what it shows changes, so a copy read that finishes later is dropped. */
  private readonly revisions = new Map<string, number>();
  /** Raised by `clear`, so a copy read or fetch for tabs that were replaced meanwhile is dropped. */
  private generation = 0;
  private readonly runningFetches = new Map<string, { isCancelled: boolean }>();

  constructor(private readonly remoteDocuments: RemoteDocumentsPort | undefined) {}

  document(canonicalKey: string): OpenedDocument | undefined {
    return this.shown.get(canonicalKey)?.document;
  }

  status(canonicalKey: string): WebDocumentStatus | undefined {
    const shown = this.shown.get(canonicalKey);
    if (shown) return { state: 'shown', fetchedAtMs: shown.fetchedAtMs, finalAddress: shown.finalAddress };
    const failure = this.missingCopies.get(canonicalKey);
    return failure ? { state: 'missingCopy', failure } : undefined;
  }

  /**
   * Asks the web for the document without validators, so a missing copy is always replaced. Rejects as
   * cancelled when the tabs were replaced meanwhile, by a workspace switch or Clear All Data.
   */
  async fetch({ location, requestId, openTabKeys }: WebDocumentFetch): Promise<OpenedDocument> {
    if (!this.remoteDocuments) throw new RemoteDocumentError('invalidRequest');
    const generation = this.generation;
    const running = { isCancelled: false };
    this.runningFetches.set(requestId, running);
    const answer = await this.remoteDocuments
      .fetch({ requestId, address: location.canonicalKey, openTabKeys })
      .finally(() => this.runningFetches.delete(requestId));
    if (generation !== this.generation || running.isCancelled) throw new RemoteDocumentError('cancelled');
    if (answer.outcome !== 'fetched') throw new RemoteDocumentError('invalidResponse');
    const document = openedDocumentOf(location, answer);
    this.show(document, answer);
    return document;
  }

  /** Stops a running fetch; its answer is dropped even when it was already on its way. */
  async cancel(requestId: string): Promise<void> {
    const running = this.runningFetches.get(requestId);
    if (!running) return;
    running.isCancelled = true;
    await this.remoteDocuments?.cancel(requestId);
  }

  /** Reads the offline copies of web tabs, never the web; a copy that cannot be read is recorded as missing. */
  async openCachedCopies(locations: readonly DocumentLocation[]): Promise<void> {
    await Promise.all(locations.map((location) => this.readCopyOnce(location)));
  }

  /** The document of a web tab, from memory or its offline copy; rejects with a `RemoteCacheError` without a copy. */
  async load(location: DocumentLocation): Promise<OpenedDocument> {
    const { canonicalKey } = location;
    if (!this.shown.has(canonicalKey) && !this.missingCopies.has(canonicalKey)) {
      await this.readCopyOnce(location);
    }
    const document = this.document(canonicalKey);
    if (document) return document;
    throw new RemoteCacheError(this.missingCopies.get(canonicalKey) ?? 'notStored');
  }

  keepOnly(isOpen: (canonicalKey: string) => boolean): void {
    const keys = new Set([...this.shown.keys(), ...this.missingCopies.keys(), ...this.pendingReads.keys()]);
    for (const canonicalKey of keys) {
      if (isOpen(canonicalKey)) continue;
      this.forget(canonicalKey);
    }
  }

  clear(): void {
    this.generation += 1;
    this.shown.clear();
    this.missingCopies.clear();
    this.pendingReads.clear();
    this.revisions.clear();
  }

  private readCopyOnce(location: DocumentLocation): Promise<void> {
    const { canonicalKey } = location;
    const pending = this.pendingReads.get(canonicalKey);
    if (pending) return pending;
    const reading = this.readCachedCopy(location).finally(() => {
      if (this.pendingReads.get(canonicalKey) === reading) this.pendingReads.delete(canonicalKey);
    });
    this.pendingReads.set(canonicalKey, reading);
    return reading;
  }

  /** Applies the copy only if nothing was shown or forgotten for its key while it was read. */
  private async readCachedCopy(location: DocumentLocation): Promise<void> {
    const { canonicalKey } = location;
    const generation = this.generation;
    const revision = this.revisionOf(canonicalKey);
    const outcome = await this.cachedCopyOf(location);
    if (generation !== this.generation || revision !== this.revisionOf(canonicalKey)) return;
    if ('failure' in outcome) this.missingCopy(outcome.canonicalKey, outcome.failure);
    else this.show(outcome.document, outcome.copy);
  }

  private async cachedCopyOf(location: DocumentLocation): Promise<CachedCopyOutcome> {
    const { canonicalKey } = location;
    if (!this.remoteDocuments) return { canonicalKey, failure: 'notStored' };
    try {
      const copy = await this.remoteDocuments.openCachedCopy(canonicalKey);
      return { document: openedDocumentOf(location, copy), copy };
    } catch (error) {
      const failure = error instanceof RemoteCacheError ? error.failure : 'storageUnavailable';
      return { canonicalKey, failure };
    }
  }

  private show(document: OpenedDocument, fetched: FetchedText): void {
    const { canonicalKey } = document.location;
    this.forget(canonicalKey);
    this.shown.set(canonicalKey, {
      document,
      fetchedAtMs: fetched.fetchedAtMs,
      finalAddress: fetched.finalAddress,
    });
  }

  private missingCopy(canonicalKey: string, failure: RemoteCacheFailure): void {
    this.forget(canonicalKey);
    this.missingCopies.set(canonicalKey, failure);
  }

  private forget(canonicalKey: string): void {
    this.shown.delete(canonicalKey);
    this.missingCopies.delete(canonicalKey);
    this.pendingReads.delete(canonicalKey);
    this.revisions.set(canonicalKey, this.revisionOf(canonicalKey) + 1);
  }

  private revisionOf(canonicalKey: string): number {
    return this.revisions.get(canonicalKey) ?? 0;
  }
}
