import type { RemoteDocumentsPort } from '@mdx/platform';

/** The offline copies of web documents, as the Privacy settings show and clear them. */
export interface WebDocumentCache extends Pick<RemoteDocumentsPort, 'cacheSize' | 'clearCache'> {
  /** Calls the listener each time the app has applied a new cache limit; returns how to stop. */
  readonly onLimitApplied?: ((listener: () => void) => () => void) | undefined;
}
