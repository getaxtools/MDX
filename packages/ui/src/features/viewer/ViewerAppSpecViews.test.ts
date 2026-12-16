import { ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryFolders,
  InMemorySpecProjects,
  InMemoryWorkspaceStore,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import * as specViewerCode from '../spec-viewer/specViewerCode';
import { specViewerViews } from '../spec-viewer/specViewerViews';
import ViewerApp from './ViewerApp.svelte';
import { untilKindCodeIsBuilt } from './kindCodeTestWait';
import { ViewerController, type ViewerSnapshot } from './ViewerController';

const translator = createTranslator();
const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const PROJECT = 'C:\\Projects\\shop';

async function renderViewer() {
  const folders = new InMemoryFolders();
  let nextId = 0;
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles({}),
    appState: new InMemoryAppState(),
    workspaceStore: new InMemoryWorkspaceStore(),
    kindRegistry: ALL_KINDS_BUILT,
    now: () => 1_000,
    createId: () => `workspace-${String((nextId += 1))}`,
  });
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests(),
    renderer: createMarkdownRenderer({ window }),
    translator,
    folders,
    specProjects: new InMemorySpecProjects({
      [PROJECT]: { files: { 'openspec/changes/add-pins/tasks.md': '- [x] 1.1' } },
    }),
    loadSpecViewerCode: () => Promise.resolve(specViewerCode),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  session.updateWorkspaceKinds(() =>
    WorkspaceKindsState.fromSaved(
      { enabledKindIds: ['markdownViewer', 'specViewer'], activeKindId: 'markdownViewer' },
      ALL_KINDS_BUILT,
    ),
  );
  render(ViewerApp, {
    controller,
    translator,
    platform: 'windows',
    appInfo: { version: '1.0.0', dataFolder: 'C:\\Data' },
  });
  return { controller, folders, snapshot: () => latest };
}

// The modules keep what they loaded, so the window without a Spec workspace comes first.
describe('ViewerApp Spec viewer pages', () => {
  it('loads no Spec viewer page in a window without a Spec workspace', async () => {
    await renderViewer();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(Object.values(specViewerViews).filter((view) => view.loaded !== undefined)).toEqual([]);
  });

  it('loads every Spec viewer page once a Spec workspace shows, and shows them', async () => {
    const { controller, folders, snapshot } = await renderViewer();
    await controller.execute({ kind: 'createWorkspace', name: 'Plans', kindId: 'specViewer' });

    await untilKindCodeIsBuilt(() =>
      Object.values(specViewerViews).every((view) => view.loaded !== undefined),
    );
    folders.pickedFolder = PROJECT;
    await controller.execute({ kind: 'openFolder' });
    expect(
      await screen.findByRole('tree', { name: translator.translate('specViewer.sidebar.title') }),
    ).toBeTruthy();
    const rootKey = snapshot()?.specProjects?.roots?.[0]?.root.canonicalKey ?? '';
    await controller.execute({ kind: 'openSpecDashboard', rootKey, folder: '' });

    expect(
      await screen.findByRole('heading', {
        name: translator.translate('specViewer.dashboard.tabTitle', { name: 'shop' }),
      }),
    ).toBeTruthy();
  });
});
