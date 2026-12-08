import { ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryFolders,
  InMemorySpecProjects,
  InMemoryWorkspaceStore,
  type SpecProjectManifest,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const PROJECT = 'C:\\Projects\\shop';

interface SavedPlace {
  readonly appState: InMemoryAppState;
  readonly workspaceStore: InMemoryWorkspaceStore;
}

function listenerCounter(specProjects: InMemorySpecProjects): () => number {
  const subscribe = specProjects.onProjectsChanged.bind(specProjects);
  let count = 0;
  vi.spyOn(specProjects, 'onProjectsChanged').mockImplementation((listener) => {
    count += 1;
    const unsubscribe = subscribe(listener);
    return () => {
      count -= 1;
      unsubscribe();
    };
  });
  return () => count;
}

async function startWindow(
  saved: SavedPlace = { appState: new InMemoryAppState(), workspaceStore: new InMemoryWorkspaceStore() },
) {
  const specProjects = new InMemorySpecProjects({
    [PROJECT]: { files: { 'openspec/specs/tabs/spec.md': '# tabs' } },
  });
  const listenerCount = listenerCounter(specProjects);
  const folders = new InMemoryFolders();
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles({}),
    ...saved,
    kindRegistry: ALL_KINDS_BUILT,
    now: () => 1_000,
  });
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests(),
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    folders,
    specProjects,
    afterPaint: (run) => run(),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  await settled();
  const turnSpecViewer = (isOn: boolean) =>
    session.updateWorkspaceKinds(() =>
      WorkspaceKindsState.fromSaved(
        {
          enabledKindIds: isOn ? ['markdownViewer', 'specViewer'] : ['markdownViewer'],
          activeKindId: 'markdownViewer',
        },
        ALL_KINDS_BUILT,
      ),
    );
  const showDefaultWorkspace = () =>
    controller.execute({
      kind: 'switchWorkspace',
      workspaceId: session.workspaces()?.lastShownOfKind('markdownViewer')?.id ?? '',
    });
  const snapshot = () => latest;
  return {
    controller,
    session,
    folders,
    specProjects,
    listenerCount,
    turnSpecViewer,
    showDefaultWorkspace,
    snapshot,
  };
}

type StartedWindow = Awaited<ReturnType<typeof startWindow>>;

async function showSpecWorkspace(started: StartedWindow) {
  started.turnSpecViewer(true);
  await started.controller.execute({ kind: 'createWorkspace', name: 'Plans', kindId: 'specViewer' });
  started.folders.pickedFolder = PROJECT;
  await started.controller.execute({ kind: 'openFolder' });
  await settled();
}

async function settled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('the Spec viewer follows its workspace kind', () => {
  it('builds nothing for the Spec viewer while its kind is off', async () => {
    const { listenerCount, specProjects } = await startWindow();

    expect(listenerCount()).toBe(0);
    expect(specProjects.watchCalls).toEqual([]);
  });

  it('keeps a shown Spec workspace as it was when its kind is turned off', async () => {
    const started = await startWindow();
    await showSpecWorkspace(started);

    started.turnSpecViewer(false);
    await settled();

    expect(started.listenerCount()).toBe(1);
    expect(started.specProjects.watchedFolders).toEqual([PROJECT]);
    expect(started.snapshot()?.specProjects?.roots).toHaveLength(1);
  });

  it('shows the saved Spec workspace after a restart, though its kind is off', async () => {
    const saved = { appState: new InMemoryAppState(), workspaceStore: new InMemoryWorkspaceStore() };
    const before = await startWindow(saved);
    await showSpecWorkspace(before);
    before.turnSpecViewer(false);
    await before.controller.saveNow();
    before.controller.stop();

    const after = await startWindow(saved);
    const specWorkspace = after.session.workspaces()?.lastShownOfKind('specViewer');
    await after.controller.execute({ kind: 'switchWorkspace', workspaceId: specWorkspace?.id ?? '' });
    await settled();

    expect(after.session.shownWorkspace()?.kindId).toBe('specViewer');
    expect(after.session.currentState().workspaceKinds.isEnabled('specViewer')).toBe(false);
    expect(after.listenerCount()).toBe(1);
    expect(after.snapshot()?.specProjects?.roots).toHaveLength(1);
  });

  it('ends its watch, its listener and its projects once another workspace is shown with the kind off', async () => {
    const started = await startWindow();
    await showSpecWorkspace(started);
    started.turnSpecViewer(false);

    await started.showDefaultWorkspace();
    await settled();

    expect(started.listenerCount()).toBe(0);
    expect(started.specProjects.watchedFolders).toEqual([]);
    expect(started.snapshot()?.specProjects).toBeUndefined();
  });

  it('starts once and shows the projects again when the kind is turned back on', async () => {
    const started = await startWindow();
    await showSpecWorkspace(started);
    await started.showDefaultWorkspace();
    started.turnSpecViewer(false);

    started.turnSpecViewer(true);
    started.turnSpecViewer(true);
    await started.controller.execute({
      kind: 'switchWorkspace',
      workspaceId: started.session.workspaces()?.lastShownOfKind('specViewer')?.id ?? '',
    });
    await settled();

    expect(started.listenerCount()).toBe(1);
    expect(started.specProjects.watchedFolders).toEqual([PROJECT]);
    expect(started.snapshot()?.specProjects?.roots).toHaveLength(1);
  });

  it('drops a scan still running when the Spec viewer stops', async () => {
    const started = await startWindow();
    const scan = started.specProjects.scanProject.bind(started.specProjects);
    const heldScans: (() => void)[] = [];
    vi.spyOn(started.specProjects, 'scanProject').mockImplementation(
      (root) =>
        new Promise<SpecProjectManifest>((resolve) => {
          heldScans.push(() => void scan(root).then(resolve));
        }),
    );
    await showSpecWorkspace(started);

    started.turnSpecViewer(false);
    await started.showDefaultWorkspace();
    for (const finishScan of heldScans) finishScan();
    await settled();

    expect(started.snapshot()?.specProjects).toBeUndefined();
    expect(started.specProjects.watchedFolders).toEqual([]);
  });
});
