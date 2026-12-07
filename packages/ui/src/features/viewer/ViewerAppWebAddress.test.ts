import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryRemoteDocuments,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ViewerApp from './ViewerApp.svelte';
import { ViewerController } from './ViewerController';

const GUIDE_ADDRESS = 'https://docs.example.org/guide.md';

async function renderViewerOnline() {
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
  const translator = createTranslator();
  const controller = new ViewerController({
    session: new ViewerSession({
      documentFiles: new InMemoryDocumentFiles({}),
      appState: new InMemoryAppState(),
      now: () => 0,
      remoteDocuments,
    }),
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
});
