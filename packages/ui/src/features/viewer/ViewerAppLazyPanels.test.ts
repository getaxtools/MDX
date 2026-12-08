import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import ViewerApp from './ViewerApp.svelte';
import { ViewerController } from './ViewerController';

vi.mock('./viewerPanels', async (importOriginal) => {
  const { viewerPanels } = await importOriginal<typeof import('./viewerPanels')>();
  const { LazyModule } = await import('../lazy-panels/LazyModule');
  const failingModule = () => new LazyModule<never>(() => Promise.reject(new Error('chunk missing')));
  return { viewerPanels: { ...viewerPanels, settings: failingModule(), folderSearch: failingModule() } };
});

const translator = createTranslator();

async function renderViewer() {
  const controller = new ViewerController({
    session: new ViewerSession({
      documentFiles: new InMemoryDocumentFiles({}),
      appState: new InMemoryAppState(),
      now: () => 0,
    }),
    requests: new InMemoryDocumentRequests([]),
    renderer: createMarkdownRenderer({ window }),
    translator,
    links: new InMemoryDocumentLinks(),
  });
  await controller.start();
  render(ViewerApp, {
    controller,
    translator,
    platform: 'windows',
    appInfo: { version: '1.0.0', dataFolder: 'C:\\Data' },
  });
  return controller;
}

describe('ViewerApp panels whose code cannot load', () => {
  it('closes a dialog whose code cannot load and says so', async () => {
    const controller = await renderViewer();

    await controller.execute({ kind: 'showSettings' });

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('goes back to the explorer when a side bar panel cannot load, and says so', async () => {
    const controller = await renderViewer();

    await controller.execute({ kind: 'showFolderSearch' });

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(screen.getByRole('navigation', { name: translator.translate('sidebar.label') })).toBeTruthy();
  });
});
