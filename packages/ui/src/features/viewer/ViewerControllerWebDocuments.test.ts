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
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from './ViewerController';

const GUIDE_KEY = 'https://docs.example.org/guide.md';

/** A viewer restarted with one web tab whose offline copy links a picture and a document beside it. */
async function viewerOfWebTab() {
  const appState = new InMemoryAppState();
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(GUIDE_KEY, {
    outcome: 'fetched',
    finalAddress: GUIDE_KEY,
    text: '# Guide\n\n![Diagram](images/diagram.png)\n\n[Other](other.md)\n',
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  });
  const newSession = () => new ViewerSession({ documentFiles, appState, now: () => 0, remoteDocuments });
  const documentFiles = new InMemoryDocumentFiles({});
  const first = newSession();
  await first.openWebDocument(GUIDE_KEY, 'open-guide');
  await first.save();
  const links = new InMemoryDocumentLinks();
  const imageUrl = vi.fn((documentPath: string, source: string) => `image://${documentPath}/${source}`);
  const controller = new ViewerController({
    session: newSession(),
    requests: new InMemoryDocumentRequests([]),
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    resources: { imageUrl },
    links,
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  return { controller, links, documentFiles, imageUrl, html: () => latest?.activeDocument?.html ?? '' };
}

describe('ViewerController web documents', () => {
  it('a relative image in a web document resolves to nothing local', async () => {
    const { html, imageUrl } = await viewerOfWebTab();

    await vi.waitFor(() => expect(html()).toContain('Guide'));

    expect(imageUrl).not.toHaveBeenCalled();
    expect(html()).not.toContain('image://');
  });

  it('a relative link in a web document opens nothing local', async () => {
    const { controller, links, documentFiles, html } = await viewerOfWebTab();
    await vi.waitFor(() => expect(html()).toContain('Guide'));
    const resolving = vi.spyOn(links, 'resolveDocumentLink');
    const inspecting = vi.spyOn(links, 'inspectDocumentLink');

    await controller.openLink({ kind: 'document', href: 'other.md' });

    expect(resolving).not.toHaveBeenCalled();
    expect(inspecting).not.toHaveBeenCalled();
    expect(documentFiles.openedPaths).toEqual([]);
  });
});
