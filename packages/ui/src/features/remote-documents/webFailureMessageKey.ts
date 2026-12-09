import { ReadmeNotFoundError } from '@mdx/core';
import type { MessageKey } from '@mdx/i18n';
import {
  RemoteCacheError,
  RemoteDocumentError,
  type RemoteCacheFailure,
  type RemoteDocumentFailure,
} from '@mdx/platform';

const KEYS_BY_FETCH_FAILURE: Record<RemoteDocumentFailure, MessageKey> = {
  invalidRequest: 'errors.remote.invalidRequest',
  busy: 'errors.remote.busy',
  cancelled: 'errors.remote.cancelled',
  addressTooLong: 'errors.remote.addressTooLong',
  notHttps: 'errors.remote.notHttps',
  hasUserInfo: 'errors.remote.hasUserInfo',
  invalidAddress: 'errors.remote.invalidAddress',
  localNetwork: 'errors.remote.localNetwork',
  blockedDomain: 'errors.remote.blockedDomain',
  notAllowedDomain: 'errors.remote.notAllowedDomain',
  turnedOffByOrganisation: 'errors.remote.turnedOffByOrganisation',
  hostNotFound: 'errors.remote.hostNotFound',
  unreachable: 'errors.remote.unreachable',
  timedOut: 'errors.remote.timedOut',
  certificateProblem: 'errors.remote.certificateProblem',
  connectionLost: 'errors.remote.connectionLost',
  tooManyRedirects: 'errors.remote.tooManyRedirects',
  invalidRedirect: 'errors.remote.invalidRedirect',
  notFound: 'errors.remote.notFound',
  signInRequired: 'errors.remote.signInRequired',
  rateLimited: 'errors.remote.rateLimited',
  serverError: 'errors.remote.serverError',
  unexpectedStatus: 'errors.remote.unexpectedStatus',
  invalidResponse: 'errors.remote.invalidResponse',
  tooLarge: 'errors.remote.tooLarge',
  webPage: 'errors.remote.webPage',
  notMarkdown: 'errors.remote.notMarkdown',
};

const KEYS_BY_CACHE_FAILURE: Record<RemoteCacheFailure, MessageKey> = {
  invalidRequest: 'errors.remoteCache.invalidRequest',
  notStored: 'errors.remoteCache.notStored',
  storageUnavailable: 'errors.remoteCache.storageUnavailable',
  notSaved: 'errors.remoteCache.notSaved',
  otherVersionStored: 'errors.remoteCache.otherVersionStored',
};

export function webFailureMessageKey(error: unknown): MessageKey {
  if (error instanceof RemoteDocumentError) return KEYS_BY_FETCH_FAILURE[error.failure];
  if (error instanceof RemoteCacheError) return KEYS_BY_CACHE_FAILURE[error.failure];
  if (error instanceof ReadmeNotFoundError) return 'errors.remote.readmeNotFound';
  return 'errors.remote.unexpected';
}
