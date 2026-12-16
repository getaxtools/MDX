import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryRemoteDocuments,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import ViewerApp from './ViewerApp.svelte';
import { ViewerController } from './ViewerController';

const GUIDE_ADDRESS = 'https://docs.example.org/guide.md';
const GUIDE_ENTRY = 'guide.md (web document)';
const FIRST_NOTE = 'C:\\Docs\\a.md';
const SECOND_NOTE = 'C:\\Docs\\b.md';

/**
 * The guide was opened and kept as the first favourite, before two local notes, and the app restarted after
 * the policy was set.
 */
async function renderViewerAfterPolicyTurnedOn() {
  const appState = new InMemoryAppState();
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(GUIDE_ADDRESS, {
    outcome: 'fetched',
    finalAddress: GUIDE_ADDRESS,
    text: '# Guide\n\nFrom the web.',
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  });
  const documentFiles = new InMemoryDocumentFiles({ [FIRST_NOTE]: '# A', [SECOND_NOTE]: '# B' });
  const newSession = () => new ViewerSession({ documentFiles, appState, now: () => 0, remoteDocuments });
  const first = newSession();
  const opened = await first.openWebDocument(GUIDE_ADDRESS, 'open-guide');
  first.updateFavourites((favourites) =>
    [FIRST_NOTE, SECOND_NOTE].reduce(
      (list, path) => list.toggle(InMemoryDocumentFiles.locationOf(path), 'file'),
      favourites.toggle(opened.location, 'file'),
    ),
  );
  await first.save();
  remoteDocuments.requests.splice(0);
  remoteDocuments.isTurnedOffByOrganisation = true;
  const session = newSession();
  const translator = createTranslator();
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests([]),
    renderer: createMarkdownRenderer({ window }),
    translator,
  });
  await controller.start();
  render(ViewerApp, {
    controller,
    translator,
    platform: 'windows',
    appInfo: { version: '1.0.0', dataFolder: 'C:\\Data' },
  });
  return { controller, session, remoteDocuments };
}

describe('ViewerApp with web documents turned off', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('policy on: hides web entries in favourites and recent files but keeps them stored', async () => {
    const { session } = await renderViewerAfterPolicyTurnedOn();

    const favourites = await screen.findByRole('region', { name: 'Favourites' });
    const recentFiles = screen.getByRole('region', { name: 'Recent Files' });

    expect(within(favourites).queryByRole('treeitem', { name: GUIDE_ENTRY })).toBeNull();
    expect(within(recentFiles).queryByRole('treeitem', { name: GUIDE_ENTRY })).toBeNull();
    const state = session.currentState();
    expect(state.favourites.favourites().map(({ location }) => location.canonicalKey)).toContain(
      GUIDE_ADDRESS,
    );
    expect(state.recentFiles.entries().map(({ location }) => location.canonicalKey)).toContain(GUIDE_ADDRESS);
  });

  it('policy on: marks the open web tab as turned off and offers no refresh', async () => {
    const { remoteDocuments } = await renderViewerAfterPolicyTurnedOn();

    expect(await screen.findByText('Turned off by your organization')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('policy on: the command palette offers no way to open a web address', async () => {
    const { controller } = await renderViewerAfterPolicyTurnedOn();

    await controller.execute({ kind: 'showCommandPalette' });
    const search = await screen.findByRole('combobox');
    search.focus();
    await userEvent.keyboard('>Open Web');

    expect(screen.queryByRole('option', { name: /Open Web Address/ })).toBeNull();
  });

  it('policy on: settings still show and clear the offline copies of web documents', async () => {
    const { controller, remoteDocuments } = await renderViewerAfterPolicyTurnedOn();

    await controller.execute({ kind: 'showSettings' });
    const privacy = within(await screen.findByRole('region', { name: 'Privacy' }));
    await privacy.findByText(/in 1 copy\./);
    await userEvent.click(privacy.getByRole('button', { name: 'Clear Cached Web Documents' }));

    expect(await privacy.findByText(/in 0 copies\./)).toBeTruthy();
    expect(remoteDocuments.copies.size).toBe(0);
  });

  it.each([
    { entry: 'b.md', keys: '{Alt>}{ArrowUp}{/Alt}' },
    { entry: 'a.md', keys: '{Alt>}{ArrowDown}{/Alt}' },
  ])(
    'policy on: moving $entry past its shown neighbour keeps the hidden web favourite first',
    async ({ entry, keys }) => {
      const { session } = await renderViewerAfterPolicyTurnedOn();
      const favourites = await screen.findByRole('region', { name: 'Favourites' });

      within(favourites).getByRole('treeitem', { name: entry }).focus();
      await userEvent.keyboard(keys);

      const storedKeys = () =>
        session
          .currentState()
          .favourites.favourites()
          .map(({ location }) => location.canonicalKey);
      const noteKey = (path: string) => InMemoryDocumentFiles.locationOf(path).canonicalKey;
      await vi.waitFor(() =>
        expect(storedKeys()).toEqual([GUIDE_ADDRESS, noteKey(SECOND_NOTE), noteKey(FIRST_NOTE)]),
      );
    },
  );
});
