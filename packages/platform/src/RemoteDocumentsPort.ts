import type { LineEnding } from './DocumentFilePort';

/** Why a web document was not fetched; its message key is `errors.remote.<failure>`. */
export const REMOTE_DOCUMENT_FAILURES = [
  'invalidRequest',
  'busy',
  'cancelled',
  'addressTooLong',
  'notHttps',
  'hasUserInfo',
  'invalidAddress',
  'localNetwork',
  'blockedDomain',
  'notAllowedDomain',
  'turnedOffByOrganisation',
  'hostNotFound',
  'unreachable',
  'timedOut',
  'certificateProblem',
  'connectionLost',
  'tooManyRedirects',
  'invalidRedirect',
  'notFound',
  'signInRequired',
  'rateLimited',
  'serverError',
  'unexpectedStatus',
  'invalidResponse',
  'tooLarge',
  'webPage',
  'notMarkdown',
] as const;

export type RemoteDocumentFailure = (typeof REMOTE_DOCUMENT_FAILURES)[number];

/** Why an offline copy could not be used; its message key is `errors.remoteCache.<failure>`. */
export const REMOTE_CACHE_FAILURES = [
  'invalidRequest',
  'notStored',
  'storageUnavailable',
  'notSaved',
  'otherVersionStored',
] as const;

export type RemoteCacheFailure = (typeof REMOTE_CACHE_FAILURES)[number];

export class RemoteDocumentError extends Error {
  constructor(readonly failure: RemoteDocumentFailure) {
    super(`The web document was not fetched: ${failure}`);
    this.name = 'RemoteDocumentError';
  }
}

export class RemoteCacheError extends Error {
  constructor(readonly failure: RemoteCacheFailure) {
    super(`The offline copy could not be used: ${failure}`);
    this.name = 'RemoteCacheError';
  }
}

/** What the server gave to ask later whether a document changed. */
export interface RemoteValidators {
  readonly etag?: string;
  readonly lastModified?: string;
}

export interface RemoteDocumentRequest extends RemoteValidators {
  /** Chosen by the caller, to cancel the request while it runs: up to 64 of `A-Z a-z 0-9 - _`. */
  readonly requestId: string;
  /**
   * A fetched document is kept offline under the web key of this address, so `openCachedCopy` finds
   * it later only when given that key.
   */
  readonly address: string;
  /**
   * The keys of the web tabs open in the window, whose offline copies a new copy may not push out.
   * List the most important tabs first: only the first 200 are protected, the rest are ignored.
   */
  readonly openTabKeys: readonly string[];
}

export interface RemoteDocumentText extends RemoteValidators {
  /** Where the document was read from, after any redirects. */
  readonly finalAddress: string;
  readonly text: string;
  readonly encoding: string;
  readonly hasByteOrderMark: boolean;
  readonly hasDecodingErrors: boolean;
  readonly lineEnding: LineEnding;
}

/** `notModified` answers only a request that carried validators. */
export type RemoteDocumentAnswer =
  | (RemoteDocumentText & { readonly outcome: 'fetched'; readonly fetchedAtMs: number })
  | (RemoteValidators & { readonly outcome: 'notModified' });

export interface CachedRemoteDocument extends RemoteDocumentText {
  readonly fetchedAtMs: number;
  readonly imagesAllowed: boolean;
}

export interface RemoteCacheSize {
  readonly bytes: number;
  readonly copies: number;
}

export interface RemoteDocumentsPort {
  /** Asks the web for a document and keeps an offline copy of a fetched one; rejects with a `RemoteDocumentError`. */
  fetch(request: RemoteDocumentRequest): Promise<RemoteDocumentAnswer>;
  /** Stops a running fetch, which then fails as `cancelled`; an id that is not running is ignored. Rejects with a `RemoteDocumentError`. */
  cancel(requestId: string): Promise<void>;
  /** Reads the offline copy without any request; rejects with a `RemoteCacheError`. */
  openCachedCopy(documentKey: string): Promise<CachedRemoteDocument>;
  /** Rejects with a `RemoteCacheError`. */
  cacheSize(): Promise<RemoteCacheSize>;
  /** Removes every offline copy and resolves to how many there were; rejects with a `RemoteCacheError`. */
  clearCache(): Promise<number>;
  /**
   * Asks where to save a copy of the document's offline copy, byte for byte as it was fetched, and
   * resolves to the saved path or `undefined` on cancel; rejects with a `RemoteCacheError`, which is
   * `otherVersionStored` when the stored copy was not fetched at `fetchedAtMs`, the version shown.
   */
  saveCopy(documentKey: string, fetchedAtMs: number): Promise<string | undefined>;
  /** True when the organisation turned web documents off, or when that cannot be read; never rejects. */
  areTurnedOffByOrganisation(): Promise<boolean>;
  /**
   * Records that the reader allowed the pictures in this document, so they may be fetched. Rejects
   * with a `RemoteCacheError`, which is `invalidRequest` when the organisation blocks web pictures,
   * since a blocked machine must not keep an answer that would take effect once the policy is lifted.
   */
  allowImages(documentKey: string): Promise<void>;
}
