import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryRemoteDocuments,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { fireEvent, render, screen } from '@testing-library/svelte';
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
