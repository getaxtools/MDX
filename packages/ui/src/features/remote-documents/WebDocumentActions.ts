import type { ViewerSession } from '@mdx/core';
import type { MessageKey, Translator } from '@mdx/i18n';
import { RemoteCacheError, RemoteDocumentError } from '@mdx/platform';
import type { NoticeAction } from '../viewer/ViewerController';
import { webFailureMessageKey } from './webFailureMessageKey';

export interface WebDocumentDependencies {
  readonly session: ViewerSession;
  readonly translator: Translator;
}

export interface WebDocumentCallbacks {
  readonly showNotice: (
    key: MessageKey,
    values?: Readonly<Record<string, string | number>>,
    actions?: readonly NoticeAction[],
  ) => void;
  readonly areWebDocumentsTurnedOff: () => boolean;
}

/** Refresh, Fetch Again and Save a Copy for web tabs, which stay read-only. */
export class WebDocumentActions {
  private requestCount = 0;

  constructor(
    private readonly dependencies: WebDocumentDependencies,
    private readonly callbacks: WebDocumentCallbacks,
  ) {}

  /** Asks the site whether the document changed; a changed one replaces it at the same reading position. */
  async refresh(canonicalKey: string): Promise<void> {
    if (this.refuseWhenTurnedOff()) return;
    try {
      const requestId = this.nextRequestId('web-refresh');
      const refreshed = await this.dependencies.session.refreshWebDocument(canonicalKey, requestId);
      if (refreshed?.outcome !== 'notModified') return;
      this.callbacks.showNotice('webDocument.noChangesSince', { fetchedAt: refreshed.fetchedAtMs });
    } catch (error) {
      this.showFailure(error);
    }
  }

  async fetchAgain(canonicalKey: string): Promise<void> {
    if (this.refuseWhenTurnedOff()) return;
    try {
      await this.dependencies.session.fetchWebDocumentAgain(canonicalKey, this.nextRequestId('web-fetch'));
    } catch (error) {
      this.showFailure(error, this.fetchAgainActions(canonicalKey));
    }
  }

  async saveCopy(canonicalKey: string): Promise<void> {
    try {
      const path = await this.dependencies.session.saveWebDocumentCopy(canonicalKey);
      if (path === undefined) return;
      this.callbacks.showNotice('webDocument.copySaved', { path }, [
        this.action('webDocument.openCopy', { kind: 'openSavedCopy', path }),
      ]);
    } catch (error) {
      this.showFailure(error, hasNoCopyOfShownVersion(error) ? this.fetchAgainActions(canonicalKey) : []);
    }
  }

  /** Lets this document's pictures load from now on; the answer is kept with its offline copy. */
  async allowImages(canonicalKey: string): Promise<void> {
    try {
      await this.dependencies.session.allowWebDocumentImages(canonicalKey);
    } catch (error) {
      this.showFailure(error, hasNoCopyOfShownVersion(error) ? this.fetchAgainActions(canonicalKey) : []);
    }
  }

  /** An edit attempt leaves the web tab read-only and offers a copy that can be edited. */
  offerCopy(canonicalKey: string): void {
    this.callbacks.showNotice('webDocument.readOnlyEditAttempt', undefined, [
      this.action('webDocument.saveCopy', { kind: 'saveWebDocumentCopy', canonicalKey }),
    ]);
  }

  fetchAgainActions(canonicalKey: string): NoticeAction[] {
    if (this.callbacks.areWebDocumentsTurnedOff()) return [];
    return [this.action('webDocument.fetchAgain', { kind: 'fetchWebDocumentAgain', canonicalKey })];
  }

  private refuseWhenTurnedOff(): boolean {
    if (!this.callbacks.areWebDocumentsTurnedOff()) return false;
    this.callbacks.showNotice('errors.remote.turnedOffByOrganisation');
    return true;
  }

  private action(labelKey: MessageKey, command: NoticeAction['command']): NoticeAction {
    return { label: this.dependencies.translator.translate(labelKey), command };
  }

  private showFailure(error: unknown, actions: readonly NoticeAction[] = []): void {
    if (error instanceof RemoteDocumentError && error.failure === 'cancelled') return;
    this.callbacks.showNotice(webFailureMessageKey(error), undefined, actions);
  }

  private nextRequestId(prefix: string): string {
    this.requestCount += 1;
    return `${prefix}-${String(this.requestCount)}`;
  }
}

/** Fetch Again cures these: it asks the site without validators, so the answer is always stored. */
function hasNoCopyOfShownVersion(error: unknown): boolean {
  return (
    error instanceof RemoteCacheError &&
    (error.failure === 'notStored' || error.failure === 'otherVersionStored')
  );
}
