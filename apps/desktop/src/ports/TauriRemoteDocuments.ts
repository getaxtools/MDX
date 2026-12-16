import {
  REMOTE_CACHE_FAILURES,
  REMOTE_DOCUMENT_FAILURES,
  RemoteCacheError,
  RemoteDocumentError,
  type CachedRemoteDocument,
  type RemoteCacheSize,
  type RemoteDocumentAnswer,
  type RemoteDocumentRequest,
  type RemoteDocumentsPort,
  type RemoteValidators,
} from '@mdx/platform';
import { tauriCommands } from './tauriCommands';

export class TauriRemoteDocuments implements RemoteDocumentsPort {
  async fetch(request: RemoteDocumentRequest): Promise<RemoteDocumentAnswer> {
    return withoutNullValidators(await fetching(tauriCommands.fetchRemoteDocument(request)));
  }

  async cancel(requestId: string): Promise<void> {
    await fetching(tauriCommands.cancelRemoteRequest(requestId));
  }

  async openCachedCopy(documentKey: string): Promise<CachedRemoteDocument> {
    return withoutNullValidators(await caching(tauriCommands.openCachedRemoteDocument(documentKey)));
  }

  cacheSize(): Promise<RemoteCacheSize> {
    return caching(tauriCommands.remoteCacheSize());
  }

  clearCache(): Promise<number> {
    return caching(tauriCommands.clearRemoteCache());
  }

  async saveCopy(documentKey: string, fetchedAtMs: number): Promise<string | undefined> {
    return (await caching(tauriCommands.saveRemoteDocumentCopy(documentKey, fetchedAtMs))) ?? undefined;
  }

  async allowImages(documentKey: string): Promise<void> {
    await caching(tauriCommands.allowRemoteImages(documentKey));
  }

  async areTurnedOffByOrganisation(): Promise<boolean> {
    try {
      return (await tauriCommands.areWebDocumentsTurnedOff()) !== false;
    } catch {
      return true;
    }
  }
}

/** The backend sends `null` for a validator the server did not give; the port leaves it out. */
function withoutNullValidators<Reply extends RemoteValidators>(reply: Reply): Reply {
  const entries = Object.entries(reply).filter(([, value]) => value !== null);
  return Object.fromEntries(entries) as Reply;
}

async function fetching<Result>(reply: Promise<Result>): Promise<Result> {
  try {
    return await reply;
  } catch (error) {
    const failure = knownCodeOf(error, REMOTE_DOCUMENT_FAILURES) ?? 'invalidRequest';
    throw new RemoteDocumentError(failure);
  }
}

async function caching<Result>(reply: Promise<Result>): Promise<Result> {
  try {
    return await reply;
  } catch (error) {
    const failure = knownCodeOf(error, REMOTE_CACHE_FAILURES) ?? 'storageUnavailable';
    throw new RemoteCacheError(failure);
  }
}

function knownCodeOf<Code extends string>(error: unknown, codes: readonly Code[]): Code | undefined {
  const sent: unknown =
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  return codes.find((code) => code === sent);
}
