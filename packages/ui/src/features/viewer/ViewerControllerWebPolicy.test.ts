import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppMenu,
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
  InMemoryRemoteDocuments,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from './ViewerController';

const GUIDE_KEY = 'https://docs.example.org/guide.md';
const OTHER_KEY = 'https://docs.example.org/other.md';
const TURNED_OFF = 'Opening web documents is turned off by your organisation.';

const LOCAL_FILES = Array.from({ length: 10 }, (_, index) => `C:\\Docs\\Note ${String(index)}.md`);

function fetched(finalAddress: string, text: string) {
  return {
    outcome: 'fetched',
    finalAddress,
    text,
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  } as const;
}

/**
 * A viewer restarted after the organisation turned web documents off. Ten local files were opened first and
 * the guide last, so the guide leads the recent files and is the active tab.
 */
async function viewerAfterPolicyTurnedOn({ isOtherOpen = false } = {}) {
  const appState = new InMemoryAppState();
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(GUIDE_KEY, fetched(GUIDE_KEY, '# Guide\n\n[Other](other.md)\n'));
  remoteDocuments.answers.set(OTHER_KEY, fetched(OTHER_KEY, '# Other\n'));
  const documentFiles = new InMemoryDocumentFiles(
    Object.fromEntries(LOCAL_FILES.map((path) => [path, '# Note'])),
  );
  const newSession = () => new ViewerSession({ documentFiles, appState, now: () => 0, remoteDocuments });
  const first = newSession();
  for (const path of LOCAL_FILES) await first.openDocument(path);
  if (isOtherOpen) await first.openWebDocument(OTHER_KEY, 'open-other');
  await first.openWebDocument(GUIDE_KEY, 'open-guide');
  await first.save();
  remoteDocuments.requests.splice(0);
  remoteDocuments.isTurnedOffByOrganisation = true;
  const requests = new InMemoryDocumentRequests([]);
  requests.startupAddresses = [OTHER_KEY];
  const menu = new InMemoryAppMenu();
  const controller = new ViewerController({
    session: newSession(),
    requests,
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    links: new InMemoryDocumentLinks(),
    menu,
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  const snapshot = () => {
    if (!latest) throw new Error('no snapshot published');
    return latest;
  };
  return { controller, menu, requests, remoteDocuments, snapshot };
}

describe('ViewerController with web documents turned off', () => {
  it('policy on: shows a restored web tab from its offline copy without a request', async () => {
    const { remoteDocuments, snapshot } = await viewerAfterPolicyTurnedOn();

    await vi.waitFor(() => expect(snapshot().activeDocument?.html).toContain('Guide'));
    expect(snapshot().areWebDocumentsTurnedOff).toBe(true);
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('policy on: asks about no address from outside the window', async () => {
    const { requests, snapshot } = await viewerAfterPolicyTurnedOn();

    requests.requestAddresses([OTHER_KEY]);

    expect(snapshot().webAddressToConfirm).toBeUndefined();
  });

  it('policy on: opens no web address dialog and fetches no typed address', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerAfterPolicyTurnedOn();

    await controller.execute({ kind: 'showOpenWebAddress' });
    await controller.execute({ kind: 'openWebAddress', address: OTHER_KEY });
    await controller.execute({ kind: 'confirmWebAddress', address: OTHER_KEY });

    expect(snapshot().openDialog).toBeUndefined();
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('policy on: a link to another web document says why it stays closed', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerAfterPolicyTurnedOn();

    await controller.openLink({ kind: 'document', href: 'other.md' }, GUIDE_KEY);

    expect(remoteDocuments.requests).toEqual([]);
    expect(snapshot().notice).toBe(TURNED_OFF);
  });

  it('policy on: refresh and fetch again send no request and offer no fetch', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerAfterPolicyTurnedOn();

    await controller.execute({ kind: 'refreshWebDocument', canonicalKey: GUIDE_KEY });
    await controller.execute({ kind: 'fetchWebDocumentAgain', canonicalKey: GUIDE_KEY });
    await controller.execute({ kind: 'reloadActiveDocument' });

    expect(remoteDocuments.requests).toEqual([]);
    expect(snapshot().notice).toBe(TURNED_OFF);
    expect(snapshot().noticeActions ?? []).toEqual([]);
  });

  it('policy on: Open Recent lists ten local files and its places open what they show', async () => {
    const { menu, remoteDocuments, snapshot } = await viewerAfterPolicyTurnedOn();
    const newestFirst = [...LOCAL_FILES].reverse();
    await vi.waitFor(() => expect(menu.shownRecentFiles).toEqual(newestFirst));

    menu.choose('openRecent.0');

    await vi.waitFor(() => expect(snapshot().activeDocument?.displayPath).toBe(newestFirst[0]));
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('policy on: a link to a web document already open focuses its tab', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerAfterPolicyTurnedOn({ isOtherOpen: true });
    await vi.waitFor(() => expect(snapshot().activeDocument?.canonicalKey).toBe(GUIDE_KEY));

    await controller.openLink({ kind: 'document', href: 'other.md' }, GUIDE_KEY);

    await vi.waitFor(() => expect(snapshot().activeDocument?.canonicalKey).toBe(OTHER_KEY));
    expect(snapshot().notice).toBeUndefined();
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('policy on: a recent web entry whose tab is open focuses that tab', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerAfterPolicyTurnedOn({ isOtherOpen: true });
    const other = snapshot()
      .viewer.recentFiles.entries()
      .find(({ location }) => location.canonicalKey === OTHER_KEY);
    if (!other) throw new Error('the other web document is not a recent file');

    await controller.openRecentFile(other);

    await vi.waitFor(() => expect(snapshot().activeDocument?.canonicalKey).toBe(OTHER_KEY));
    expect(snapshot().notice).toBeUndefined();
    expect(remoteDocuments.requests).toEqual([]);
  });
});
