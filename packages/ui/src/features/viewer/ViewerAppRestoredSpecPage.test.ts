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
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LazyModule } from '../lazy-panels/LazyModule';
import * as specViewerCode from '../spec-viewer/specViewerCode';
import { specViewerViews } from '../spec-viewer/specViewerViews';
import ViewerApp from './ViewerApp.svelte';
import { untilKindCodeIsBuilt } from './kindCodeTestWait';
import { ViewerController, type ViewerSnapshot } from './ViewerController';

const translator = createTranslator();
const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const PROJECT = 'C:\\Projects\\shop';
const DASHBOARD_TITLE = translator.translate('specViewer.dashboard.tabTitle', { name: 'shop' });

type Dashboard = Awaited<ReturnType<typeof specViewerViews.dashboard.load>>;
const importDashboard = () => import('../spec-viewer/SpecDashboard.svelte').then((module) => module.default);

/** The page was left for the kinds page, and its code was never asked for. */
async function renderKindsPageOverASpecDashboard() {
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
  await controller.execute({ kind: 'createWorkspace', name: 'Plans', kindId: 'specViewer' });
  folders.pickedFolder = PROJECT;
  await controller.execute({ kind: 'openFolder' });
  await untilKindCodeIsBuilt(() => latest?.specProjects?.roots?.[0] !== undefined);
  const rootKey = latest?.specProjects?.roots?.[0]?.root.canonicalKey ?? '';
  await controller.execute({ kind: 'openSpecDashboard', rootKey, folder: '' });
  await controller.execute({ kind: 'showWorkspaceKindsPage' });
  render(ViewerApp, {
    controller,
    translator,
    platform: 'windows',
    appInfo: { version: '1.0.0', dataFolder: 'C:\\Data' },
  });
  await screen.findByRole('main', { name: translator.translate('workspaceKinds.page.title') });
}

async function openSpecViewerFromItsCard() {
  const kind = translator.translate('workspaceKinds.kind.specViewer');
  await userEvent.click(
    screen.getByRole('button', { name: translator.translate('workspaceKinds.page.open', { kind }) }),
  );
}

describe('ViewerApp restored Spec viewer page', () => {
  beforeEach(() => {
    specViewerViews.dashboard = new LazyModule(importDashboard);
  });

  it('puts the focus in a restored Spec page whose code arrives after its kind is opened', async () => {
    let deliverCode: () => void = () => undefined;
    const codeDelivered = new Promise<void>((resolve) => (deliverCode = resolve));
    const importWhenDelivered = vi.fn(async (): Promise<Dashboard> => {
      await codeDelivered;
      return importDashboard();
    });
    specViewerViews.dashboard = new LazyModule(importWhenDelivered);
    await renderKindsPageOverASpecDashboard();

    await openSpecViewerFromItsCard();
    await waitFor(() => expect(importWhenDelivered).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    deliverCode();

    const page = await screen.findByRole('article', { name: DASHBOARD_TITLE });
    await waitFor(() => expect(page.contains(document.activeElement)).toBe(true));
  });

  it('says so when a restored Spec page cannot load, and keeps the window usable', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    specViewerViews.dashboard = new LazyModule<never>(() => Promise.reject(new Error('chunk missing')));
    await renderKindsPageOverASpecDashboard();

    await openSpecViewerFromItsCard();

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(screen.queryByRole('article', { name: DASHBOARD_TITLE })).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    await userEvent.keyboard('{Control>}{Shift>}P{/Shift}{/Control}');
    expect(await screen.findByRole('dialog', { name: translator.translate('palette.label') })).toBeTruthy();
  });
});
