import { notesLocationOf, ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
  InMemoryNoteFiles,
  InMemoryNotesIndex,
  InMemoryNotesLocations,
  InMemoryNoteTransfer,
  InMemorySpecProjects,
  InMemoryWorkspaceFiles,
  InMemoryWorkspaceStore,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import * as specViewerCode from '../spec-viewer/specViewerCode';
import ViewerApp from './ViewerApp.svelte';
import { ViewerController, type ViewerSnapshot } from './ViewerController';

vi.mock('./viewerPanels', async (importOriginal) => {
  const { viewerPanels } = await importOriginal<typeof import('./viewerPanels')>();
  const { LazyModule } = await import('../lazy-panels/LazyModule');
  const failingModule = () => new LazyModule<never>(() => Promise.reject(new Error('chunk missing')));
  return {
    viewerPanels: {
      ...viewerPanels,
      settings: failingModule(),
      folderSearch: failingModule(),
      workspaceDialogs: failingModule(),
      noteExport: failingModule(),
      noteLinkUpdates: failingModule(),
      kindSettings: failingModule(),
    },
  };
});

vi.mock('../spec-viewer/specViewerViews', async () => {
  const { LazyModule } = await import('../lazy-panels/LazyModule');
  const failingModule = () => new LazyModule<never>(() => Promise.reject(new Error('chunk missing')));
  return {
    specViewerViews: {
      projectsSection: failingModule(),
      dashboard: failingModule(),
      changePage: failingModule(),
      featurePage: failingModule(),
      previewPage: failingModule(),
    },
  };
});

const translator = createTranslator();
const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const DRAFT = 'E:\\Journal\\Draft.md';
const INBOX_TEXT = '# Inbox\n\nSee [[Draft]].\n';

function renderApp(controller: ViewerController) {
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  render(ViewerApp, {
    controller,
    translator,
    platform: 'windows',
    appInfo: { version: '1.0.0', dataFolder: 'C:\\Data' },
  });
  return () => latest;
}

async function renderViewer({ workspaceFiles }: { workspaceFiles?: InMemoryWorkspaceFiles } = {}) {
  const controller = new ViewerController({
    session: new ViewerSession({
      documentFiles: new InMemoryDocumentFiles({}),
      appState: new InMemoryAppState(),
      workspaceStore: new InMemoryWorkspaceStore(),
      now: () => 0,
    }),
    requests: new InMemoryDocumentRequests([]),
    renderer: createMarkdownRenderer({ window }),
    translator,
    links: new InMemoryDocumentLinks(),
    ...(workspaceFiles ? { workspaceFiles } : {}),
  });
  await controller.start();
  const snapshot = renderApp(controller);
  return { controller, snapshot };
}

async function renderViewerInJournal() {
  const texts = { [DRAFT]: '# Draft\n', 'E:\\Journal\\Inbox.md': INBOX_TEXT };
  const noteFiles = new InMemoryNoteFiles({ texts });
  const notesIndex = new InMemoryNotesIndex();
  let nextId = 0;
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles(texts),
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
    notesLocations: new InMemoryNotesLocations(),
    noteFiles,
    notesIndex,
    noteTransfer: new InMemoryNoteTransfer(),
  });
  await controller.start();
  session.updateWorkspaceKinds(() =>
    WorkspaceKindsState.fromSaved(
      { enabledKindIds: ['markdownViewer', 'notes'], activeKindId: 'markdownViewer' },
      ALL_KINDS_BUILT,
    ),
  );
  await controller.execute({
    kind: 'createWorkspace',
    name: 'Journal',
    kindId: 'notes',
    notesLocationPath: JOURNAL,
  });
  const shown = session.shownWorkspace();
  const locationId = shown ? notesLocationOf(shown)?.locationId : undefined;
  if (locationId !== undefined)
    notesIndex.sendStatus({
      locationId,
      indexed: 2,
      toIndex: 2,
      isBuilding: false,
      wasRebuilt: false,
      isWatched: true,
    });
  const snapshot = renderApp(controller);
  return { controller, noteFiles, notesIndex, snapshot };
}

async function renderViewerInSpecWorkspace() {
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
    specProjects: new InMemorySpecProjects({}),
    loadSpecViewerCode: () => Promise.resolve(specViewerCode),
  });
  await controller.start();
  session.updateWorkspaceKinds(() =>
    WorkspaceKindsState.fromSaved(
      { enabledKindIds: ['markdownViewer', 'specViewer'], activeKindId: 'markdownViewer' },
      ALL_KINDS_BUILT,
    ),
  );
  renderApp(controller);
  await controller.execute({ kind: 'createWorkspace', name: 'Plans', kindId: 'specViewer' });
}

describe('ViewerApp panels whose code cannot load', () => {
  it('says so when the spec projects section cannot load, and keeps the side bar', async () => {
    await renderViewerInSpecWorkspace();

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(screen.getByRole('navigation', { name: translator.translate('sidebar.label') })).toBeTruthy();
  });

  it('closes a dialog whose code cannot load and says so', async () => {
    const { controller } = await renderViewer();

    await controller.execute({ kind: 'showSettings' });

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('goes back to the explorer when a side bar panel cannot load, and says so', async () => {
    const { controller } = await renderViewer();

    await controller.execute({ kind: 'showFolderSearch' });

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(screen.getByRole('navigation', { name: translator.translate('sidebar.label') })).toBeTruthy();
  });

  it('says so when the kind choices cannot load, and keeps the kind bar', async () => {
    await renderViewerInJournal();
    const gear = screen.getByRole('button', { name: translator.translate('controlWheel.gear.label') });

    await userEvent.click(gear);

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(gear.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(gear);
  });

  it('cancels opening a workspace file when its question cannot load, and says so', async () => {
    const workspaceFiles = new InMemoryWorkspaceFiles();
    workspaceFiles.pickedFile = {
      path: 'D:\\team\\handbook.mdxworkspace',
      folder: 'D:\\team',
      text: JSON.stringify({
        format: 'mdx-workspace',
        formatVersion: 1,
        name: 'Handbook',
        kind: 'markdownViewer',
        roots: [],
      }),
    };
    const { controller, snapshot } = await renderViewer({ workspaceFiles });

    await controller.execute({ kind: 'openWorkspaceFile' });

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(snapshot()?.openDialog).toBeUndefined();
    expect(snapshot()?.workspaces?.pendingFile).toBeUndefined();
  });

  it('forgets a notes export when its dialog cannot load, and says so', async () => {
    const { controller, snapshot } = await renderViewerInJournal();

    await controller.execute({
      kind: 'showNotesExport',
      notes: { kind: 'folder', path: JOURNAL },
      name: 'Journal',
    });

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(snapshot()?.openDialog).toBeUndefined();
    expect(snapshot()?.notes?.noteExport).toBeUndefined();
  });

  it('leaves the links as they are when the link update question cannot load, and says so', async () => {
    const { controller, noteFiles, notesIndex, snapshot } = await renderViewerInJournal();
    notesIndex.linkUpdatePlans.set('Draft.md', {
      notes: [
        {
          path: 'Inbox.md',
          pathOnceUndone: 'Inbox.md',
          contentHash: InMemoryNoteFiles.contentHashOf(INBOX_TEXT),
          edits: [{ start: 15, end: 20, before: 'Draft', after: 'Plan' }],
          lines: [{ lineNumber: 3, before: 'See [[Draft]].', after: 'See [[Plan]].' }],
        },
      ],
      notUpdated: [],
    });

    await controller.execute({
      kind: 'renameNote',
      note: InMemoryDocumentFiles.locationOf(DRAFT),
      name: 'Plan',
    });

    expect(await screen.findByText(translator.translate('viewer.panel.loadFailed'))).toBeTruthy();
    expect(snapshot()?.openDialog).toBeUndefined();
    expect(snapshot()?.notes?.linkUpdates).toBeUndefined();
    expect(noteFiles.textOf('E:\\Journal\\Inbox.md')).toBe(INBOX_TEXT);
  });
});
