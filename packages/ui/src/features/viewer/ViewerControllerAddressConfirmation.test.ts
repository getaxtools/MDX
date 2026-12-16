import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryRemoteDocuments,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it } from 'vitest';
import { ViewerController, type ViewerSnapshot } from './ViewerController';

const GUIDE_ADDRESS = 'https://docs.example.org/guide.md';
const OTHER_ADDRESS = 'https://docs.example.org/other.md';

async function startedViewer(startupAddresses: readonly string[] = []) {
  const remoteDocuments = new InMemoryRemoteDocuments();
  for (const address of [GUIDE_ADDRESS, OTHER_ADDRESS]) {
    remoteDocuments.answers.set(address, {
      outcome: 'fetched',
      finalAddress: address,
      text: '# Guide',
      encoding: 'utf-8',
      hasByteOrderMark: false,
      hasDecodingErrors: false,
      lineEnding: 'lf',
      fetchedAtMs: 0,
    });
  }
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles({}),
    appState: new InMemoryAppState(),
    now: () => 0,
    remoteDocuments,
  });
  const requests = new InMemoryDocumentRequests([]);
  requests.startupAddresses = startupAddresses;
  const controller = new ViewerController({
    session,
    requests,
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  return {
    controller,
    session,
    requests,
    remoteDocuments,
    addressToConfirm: () => latest?.webAddressToConfirm,
    openKeys: () =>
      session
        .currentState()
        .tabStrip.tabs()
        .map((tab) => tab.location.canonicalKey),
    activeKey: () => session.currentState().tabStrip.activeTab()?.location.canonicalKey,
  };
}

describe('ViewerController addresses from outside the window', () => {
  it('command-line address: asks first and makes no request until Open', async () => {
    const { controller, requests, remoteDocuments, addressToConfirm, activeKey } = await startedViewer([
      GUIDE_ADDRESS,
    ]);

    expect(requests.addressListenersAtStartupTake).toBe(1);
    expect(addressToConfirm()).toBe(GUIDE_ADDRESS);
    expect(remoteDocuments.requests).toEqual([]);

    await controller.execute({ kind: 'confirmWebAddress', address: GUIDE_ADDRESS });

    expect(addressToConfirm()).toBeUndefined();
    expect(remoteDocuments.requests.map((request) => request.address)).toEqual([GUIDE_ADDRESS]);
    expect(activeKey()).toBe(GUIDE_ADDRESS);
  });

  it('command-line address: Cancel drops it without a request', async () => {
    const { controller, remoteDocuments, addressToConfirm } = await startedViewer([GUIDE_ADDRESS]);

    await controller.execute({ kind: 'declineWebAddress', address: GUIDE_ADDRESS });

    expect(addressToConfirm()).toBeUndefined();
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('internet shortcut dropped: its address waits for Open', async () => {
    const { requests, remoteDocuments, addressToConfirm } = await startedViewer();

    requests.requestAddresses([GUIDE_ADDRESS]);

    expect(addressToConfirm()).toBe(GUIDE_ADDRESS);
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('asks about one address at a time, in order, and once each', async () => {
    const { controller, requests, addressToConfirm } = await startedViewer([GUIDE_ADDRESS]);

    requests.requestAddresses([GUIDE_ADDRESS, OTHER_ADDRESS]);
    expect(addressToConfirm()).toBe(GUIDE_ADDRESS);
    await controller.execute({ kind: 'declineWebAddress', address: GUIDE_ADDRESS });
    expect(addressToConfirm()).toBe(OTHER_ADDRESS);
    await controller.execute({ kind: 'declineWebAddress', address: OTHER_ADDRESS });

    expect(addressToConfirm()).toBeUndefined();
  });

  it('keeps no more than eight addresses waiting however many arrive', async () => {
    const { controller, requests, addressToConfirm } = await startedViewer();
    const addresses = Array.from(
      { length: 20 },
      (_, index) => `https://docs.example.org/${String(index)}.md`,
    );

    for (const address of addresses) requests.requestAddresses([address]);
    const asked: string[] = [];
    while (addressToConfirm() !== undefined) {
      const address = addressToConfirm() ?? '';
      asked.push(address);
      await controller.execute({ kind: 'declineWebAddress', address });
    }

    expect(asked).toEqual(addresses.slice(0, 8));
  });

  it('never asks about an address the app would refuse', async () => {
    const { requests, addressToConfirm } = await startedViewer([
      'http://docs.example.org/guide.md',
      'https://user:secret@docs.example.org/guide.md',
      'https://127.0.0.1/guide.md',
    ]);

    requests.requestAddresses(['file:///C:/notes.md', 'not an address']);

    expect(addressToConfirm()).toBeUndefined();
  });

  it('holds the next question while a confirmed address opens, so both open', async () => {
    const { controller, remoteDocuments, addressToConfirm, openKeys } = await startedViewer([
      GUIDE_ADDRESS,
      OTHER_ADDRESS,
    ]);
    remoteDocuments.isHeld = true;

    const firstOpen = controller.execute({ kind: 'confirmWebAddress', address: GUIDE_ADDRESS });
    await Promise.resolve();
    expect(addressToConfirm()).toBeUndefined();
    await controller.execute({ kind: 'confirmWebAddress', address: OTHER_ADDRESS });
    remoteDocuments.release();
    await firstOpen;
    expect(addressToConfirm()).toBe(OTHER_ADDRESS);
    await controller.execute({ kind: 'confirmWebAddress', address: OTHER_ADDRESS });

    expect(openKeys()).toEqual([GUIDE_ADDRESS, OTHER_ADDRESS]);
  });

  it('ignores an Open meant for an address no longer asked about', async () => {
    const { controller, remoteDocuments, addressToConfirm } = await startedViewer([OTHER_ADDRESS]);

    await controller.execute({ kind: 'confirmWebAddress', address: GUIDE_ADDRESS });
    await controller.execute({ kind: 'declineWebAddress', address: GUIDE_ADDRESS });

    expect(addressToConfirm()).toBe(OTHER_ADDRESS);
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('a repeated Open approves only the address it was meant for', async () => {
    const { controller, remoteDocuments, addressToConfirm } = await startedViewer([
      GUIDE_ADDRESS,
      OTHER_ADDRESS,
    ]);

    await Promise.all([
      controller.execute({ kind: 'confirmWebAddress', address: GUIDE_ADDRESS }),
      controller.execute({ kind: 'confirmWebAddress', address: GUIDE_ADDRESS }),
    ]);

    expect(remoteDocuments.requests.map((request) => request.address)).toEqual([GUIDE_ADDRESS]);
    expect(addressToConfirm()).toBe(OTHER_ADDRESS);
  });
});
