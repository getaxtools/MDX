import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
  InMemoryRemoteDocuments,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import ViewerApp from './ViewerApp.svelte';
import { ViewerController } from './ViewerController';

const GUIDE_ADDRESS = 'https://docs.example.org/guide.md';
/** The editor and the equation editor load on first use, which can take seconds on a busy machine. */
const EDITOR_WAIT = { timeout: 5_000 };

/** A viewer that can reach the guide, started with the given local documents open. */
async function renderViewerOnline(
  guideText = '# Guide\n\nFrom the web.',
  localFiles: Readonly<Record<string, string>> = {},
) {
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(GUIDE_ADDRESS, {
    outcome: 'fetched',
    finalAddress: GUIDE_ADDRESS,
    text: guideText,
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  });
  const translator = createTranslator();
  const controller = new ViewerController({
    session: new ViewerSession({
      documentFiles: new InMemoryDocumentFiles(localFiles),
      appState: new InMemoryAppState(),
      now: () => 0,
      remoteDocuments,
    }),
    requests: new InMemoryDocumentRequests(Object.keys(localFiles)),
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
  return { controller };
}

describe('ViewerApp web addresses', () => {
  it('enter opens the address', async () => {
    const { controller } = await renderViewerOnline();
    const opener = await screen.findByRole('button', { name: 'Explorer' });
    opener.focus();
    await controller.execute({ kind: 'showOpenWebAddress' });
    const input = await screen.findByRole('textbox', { name: 'Web address' });

    await userEvent.type(input, `${GUIDE_ADDRESS}{Enter}`);

    expect(await screen.findByRole('tab', { name: 'guide.md (web document)', selected: true })).toBeTruthy();
    const article = await screen.findByRole('article', { name: 'guide.md' });
    await vi.waitFor(() => expect(document.activeElement).toBe(article.closest('main')));
    expect(screen.queryByRole('dialog', { name: 'Open Web Address' })).toBeNull();
  });

  it('Clear All Data says it also removes the copies of web documents', async () => {
    const { controller } = await renderViewerOnline();

    await controller.execute({ kind: 'confirmClearAllData' });

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('the copies of web documents');
  });
});

describe('ViewerApp links while the next tab is still loading', () => {
  it('a link in the web document still on screen opens a web document, not a local file', async () => {
    const LOCAL = 'C:\\Docs\\local.md';
    const OTHER_ADDRESS = 'https://docs.example.org/other.md';
    const documentFiles = new InMemoryDocumentFiles({
      [LOCAL]: '# Local',
      'C:\\Docs\\other.md': '# Local other',
    });
    const remoteDocuments = new InMemoryRemoteDocuments();
    remoteDocuments.answers.set(GUIDE_ADDRESS, fetchedAnswer(GUIDE_ADDRESS, '# Guide\n\n[Other](other.md)'));
    remoteDocuments.answers.set(OTHER_ADDRESS, fetchedAnswer(OTHER_ADDRESS, '# Other'));
    const links = new InMemoryDocumentLinks();
    const translator = createTranslator();
    const session = new ViewerSession({
      documentFiles,
      appState: new InMemoryAppState(),
      now: () => 0,
      remoteDocuments,
    });
    const controller = new ViewerController({
      session,
      requests: new InMemoryDocumentRequests([LOCAL]),
      renderer: createMarkdownRenderer({ window }),
      translator,
      links,
    });
    await controller.start();
    render(ViewerApp, {
      controller,
      translator,
      platform: 'windows',
      appInfo: { version: '1.0.0', dataFolder: 'C:\\Data' },
    });
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_ADDRESS });
    await screen.findByRole('link', { name: 'Other' });
    // The local document stays loading, so the guide is still on screen after its tab is selected.
    vi.spyOn(session, 'loadActiveDocument').mockReturnValueOnce(new Promise(() => undefined));
    const resolving = vi.spyOn(links, 'resolveDocumentLink');

    await userEvent.click(screen.getByRole('tab', { name: 'local.md' }));
    await screen.findByRole('tab', { name: 'local.md', selected: true });
    await userEvent.click(
      within(screen.getByRole('article', { name: 'guide.md' })).getByRole('link', { name: 'Other' }),
    );

    await vi.waitFor(() => expect(remoteDocuments.requests.at(-1)?.address).toBe(OTHER_ADDRESS));
    expect(resolving).not.toHaveBeenCalled();
  });
});

function fetchedAnswer(address: string, text: string) {
  return {
    outcome: 'fetched',
    finalAddress: address,
    text,
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  } as const;
}

describe('ViewerApp web documents and the editor', () => {
  beforeAll(async () => {
    await import('@mdx/editor');
  }, 60_000);

  // CodeMirror measures text positions, which jsdom does not lay out.
  beforeEach(() => {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [new DOMRect(0, 0, 1, 1)],
    });
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => new DOMRect(0, 0, 1, 1),
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
    Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  });

  it('edit formula on a web page offers a copy and leaves no formula edit for the next editor', async () => {
    const AREA = 'C:\\Docs\\Area.md';
    const { controller } = await renderViewerOnline('Area $a$ and $x^2$ here.', {
      [AREA]: 'Area $b$ and $y^2$ here.',
    });
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_ADDRESS });
    await screen.findByRole('tab', { name: 'guide.md (web document)', selected: true });
    const formula = await vi.waitFor(() => {
      const shown = [...document.querySelectorAll('.mdx-math-inline')].at(1);
      return shown ?? Promise.reject(new Error('The preview has no formula yet'));
    });

    await fireEvent.contextMenu(formula);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit Formula' }));
    expect(await screen.findByText('Web documents are read-only. Save a copy to edit it.')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Area.md' }));
    await controller.execute({ kind: 'toggleEditing' });

    await screen.findByRole('textbox', { name: 'Source of Area.md' }, EDITOR_WAIT);
    await expect(screen.findByRole('dialog', { name: 'Equation' }, { timeout: 1_000 })).rejects.toThrow();
  });
});
