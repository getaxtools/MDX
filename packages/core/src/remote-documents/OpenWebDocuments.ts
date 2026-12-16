import {
  RemoteCacheError,
  RemoteDocumentError,
  type CachedRemoteDocument,
  type DocumentLocation,
  type OpenedDocument,
  type RemoteCacheFailure,
  type RemoteDocumentAnswer,
  type RemoteDocumentText,
  type RemoteDocumentsPort,
  type RemoteValidators,
} from '@mdx/platform';

/** What a web tab shows: its document with the time it was fetched, or why its offline copy is missing. */
export type WebDocumentStatus =
  | {
      readonly state: 'shown';
      readonly fetchedAtMs: number;
      readonly finalAddress: string;
      readonly imagesAllowed: boolean;
    }
  | { readonly state: 'missingCopy'; readonly failure: RemoteCacheFailure };

export interface WebDocumentFetch {
  readonly location: DocumentLocation;
  readonly requestId: string;
  readonly openTabKeys: readonly string[];
}

/** A fetch of whichever of several locations the web has first, as for the README of a repository. */
export interface WebDocumentsFetch {
  readonly locations: readonly DocumentLocation[];
  readonly requestId: string;
  readonly openTabKeys: readonly string[];
}

/** What a refresh found: the document unchanged since it was fetched, or its new version, now shown. */
export type WebDocumentRefresh =
  | { readonly outcome: 'notModified'; readonly fetchedAtMs: number }
  | { readonly outcome: 'changed'; readonly document: OpenedDocument };

type FetchedText = RemoteDocumentText & { readonly fetchedAtMs: number };

type CachedCopyOutcome =
  | { readonly document: OpenedDocument; readonly copy: CachedRemoteDocument }
  | { readonly canonicalKey: string; readonly failure: RemoteCacheFailure };

interface ShownWebDocument {
  readonly document: OpenedDocument;
  readonly fetchedAtMs: number;
  readonly finalAddress: string;
  readonly validators: RemoteValidators;
  readonly imagesAllowed: boolean;
}

function validatorsOf({ etag, lastModified }: RemoteValidators): RemoteValidators {
  return {
    ...(etag === undefined ? {} : { etag }),
    ...(lastModified === undefined ? {} : { lastModified }),
  };
}

interface RunningFetch {
  readonly remoteDocuments: RemoteDocumentsPort;
  /** True once the fetch was cancelled or the tabs it was for were replaced. */
  readonly isStopped: () => boolean;
}

async function askWeb(
  { remoteDocuments, isStopped }: RunningFetch,
  { location, requestId, openTabKeys }: WebDocumentFetch,
  validators: RemoteValidators,
): Promise<RemoteDocumentAnswer> {
  if (isStopped()) throw new RemoteDocumentError('cancelled');
  const answer = await remoteDocuments.fetch({
    requestId,
    address: location.canonicalKey,
    ...validators,
    openTabKeys,
  });
  if (isStopped()) throw new RemoteDocumentError('cancelled');
  return answer;
}

/** The fetched document, or undefined when the web has none at that address. */
async function askWebUnlessNotFound(
  running: RunningFetch,
  request: WebDocumentFetch,
): Promise<FetchedText | undefined> {
  try {
    const answer = await askWeb(running, request, {});
    if (answer.outcome !== 'fetched') throw new RemoteDocumentError('invalidResponse');
    return answer;
  } catch (error) {
    if (error instanceof RemoteDocumentError && error.failure === 'notFound') return undefined;
    throw error;
  }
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
    if (shown) {
      return {
        state: 'shown',
        fetchedAtMs: shown.fetchedAtMs,
        finalAddress: shown.finalAddress,
        imagesAllowed: shown.imagesAllowed,
      };
    }
    const failure = this.missingCopies.get(canonicalKey);
    return failure ? { state: 'missingCopy', failure } : undefined;
  }

  /** Asks the web for the document without validators, so a missing copy is always replaced. */
  async fetch(request: WebDocumentFetch): Promise<OpenedDocument> {
    const answer = await this.ask(request, {});
    if (answer.outcome !== 'fetched') throw new RemoteDocumentError('invalidResponse');
    return this.showFetched(request.location, answer);
  }

  /**
   * Asks the web for each location in turn, one request at a time under the same id, and shows the first
   * found; rejects as `notFound` when none is. Any other failure, or a cancel, stops at once.
   */
  fetchFirstFound({ locations, requestId, openTabKeys }: WebDocumentsFetch): Promise<OpenedDocument> {
    return this.whileRunning(requestId, async (running) => {
      for (const location of locations) {
        const fetched = await askWebUnlessNotFound(running, { location, requestId, openTabKeys });
        if (fetched) return this.showFetched(location, fetched);
      }
      throw new RemoteDocumentError('notFound');
    });
  }

  /**
   * Asks the web whether the shown document changed, sending what the server gave with it; a changed
   * one replaces it. Without a shown document this is a plain fetch.
   */
  async refresh(request: WebDocumentFetch): Promise<WebDocumentRefresh> {
    const shown = this.shown.get(request.location.canonicalKey);
    const answer = await this.ask(request, shown?.validators ?? {});
    if (answer.outcome === 'fetched') {
      return {
        outcome: 'changed',
        document: this.showFetched(request.location, answer, shown?.imagesAllowed ?? false),
      };
    }
    if (!shown) throw new RemoteDocumentError('invalidResponse');
    return { outcome: 'notModified', fetchedAtMs: shown.fetchedAtMs };
  }

  /**
   * Records that the reader allowed this document's pictures, so the next render may ask for them.
   * The kept copy holds the answer, so a document with no copy is refused rather than shown as
   * allowing pictures it cannot prove the reader agreed to.
   */
  async allowImages(canonicalKey: string): Promise<void> {
    const shown = this.shown.get(canonicalKey);
    if (!this.remoteDocuments || !shown) throw new RemoteCacheError('notStored');
    await this.remoteDocuments.allowImages(canonicalKey);
    if (this.shown.get(canonicalKey) === shown) {
      this.shown.set(canonicalKey, { ...shown, imagesAllowed: true });
    }
  }

  /**
   * Saves the offline copy byte for byte where the user chooses; resolves to its path, or undefined on cancel.
   * Refuses when the stored copy is not the version shown, as after another window refreshed it.
   */
  saveCopy(canonicalKey: string): Promise<string | undefined> {
    const shown = this.shown.get(canonicalKey);
    if (!this.remoteDocuments || !shown) return Promise.reject(new RemoteCacheError('notStored'));
    return this.remoteDocuments.saveCopy(canonicalKey, shown.fetchedAtMs);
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

  private ask(request: WebDocumentFetch, validators: RemoteValidators): Promise<RemoteDocumentAnswer> {
    return this.whileRunning(request.requestId, (running) => askWeb(running, request, validators));
  }

  /** Rejects as cancelled when the tabs were replaced meanwhile, by a workspace switch or Clear All Data. */
  private async whileRunning<Result>(
    requestId: string,
    run: (running: RunningFetch) => Promise<Result>,
  ): Promise<Result> {
    const { remoteDocuments } = this;
    if (!remoteDocuments) throw new RemoteDocumentError('invalidRequest');
    const generation = this.generation;
    const cancellation = { isCancelled: false };
    this.runningFetches.set(requestId, cancellation);
    const isStopped = () => generation !== this.generation || cancellation.isCancelled;
    try {
      return await run({ remoteDocuments, isStopped });
    } finally {
      this.runningFetches.delete(requestId);
    }
  }

  private showFetched(
    location: DocumentLocation,
    fetched: FetchedText,
    imagesAllowed = false,
  ): OpenedDocument {
    const document = openedDocumentOf(location, fetched);
    this.show(document, fetched, imagesAllowed);
    return document;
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
    else this.show(outcome.document, outcome.copy, outcome.copy.imagesAllowed);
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

  private show(document: OpenedDocument, fetched: FetchedText, imagesAllowed: boolean): void {
    const { canonicalKey } = document.location;
    this.forget(canonicalKey);
    this.shown.set(canonicalKey, {
      document,
      fetchedAtMs: fetched.fetchedAtMs,
      finalAddress: fetched.finalAddress,
      validators: validatorsOf(fetched),
      imagesAllowed,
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
