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
import * as specViewerCode from './specViewerCode';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const PROJECT = 'C:\\Projects\\shop';
const DELTA_PATH = 'C:\\Projects\\shop\\openspec\\changes\\add-pins\\specs\\tabs\\spec.md';
const DELTA = '## ADDED Requirements\n\n### Requirement: Pin tabs\nThe viewer SHALL pin.\n';

interface SavedPlace {
  readonly appState: InMemoryAppState;
  readonly workspaceStore: InMemoryWorkspaceStore;
}

type SpecViewerCode = typeof specViewerCode;

interface WindowOptions {
  readonly saved?: SavedPlace;
  readonly loadSpecViewerCode?: () => Promise<SpecViewerCode>;
  readonly requests?: InMemoryDocumentRequests;
  readonly documentFiles?: InMemoryDocumentFiles;
}

/** Spec viewer code whose imports end, or fail, only when the test says so. */
function heldSpecViewerCode() {
  const imports: { finish: () => void; fail: () => void }[] = [];
  const load = () =>
    new Promise<SpecViewerCode>((resolve, reject) => {
      imports.push({ finish: () => resolve(specViewerCode), fail: () => reject(new Error('offline')) });
    });
  return { load, imports };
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

function openWindow({
  saved = { appState: new InMemoryAppState(), workspaceStore: new InMemoryWorkspaceStore() },
  loadSpecViewerCode = () => Promise.resolve(specViewerCode),
  requests = new InMemoryDocumentRequests(),
  documentFiles = new InMemoryDocumentFiles({ [DELTA_PATH]: DELTA }),
}: WindowOptions = {}) {
  const specProjects = new InMemorySpecProjects({
    [PROJECT]: {
      files: {
        'openspec/specs/tabs/spec.md': '# tabs',
        'openspec/changes/add-pins/tasks.md': '- [ ] 1.1',
        'openspec/changes/add-pins/specs/tabs/spec.md': DELTA,
      },
    },
  });
  const listenerCount = listenerCounter(specProjects);
  const folders = new InMemoryFolders();
  let clockMs = 1_000;
  const session = new ViewerSession({
    documentFiles,
    ...saved,
    kindRegistry: ALL_KINDS_BUILT,
    now: () => (clockMs += 1),
  });
  const controller = new ViewerController({
    session,
    requests,
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    folders,
    specProjects,
    loadSpecViewerCode,
    afterPaint: (run) => run(),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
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
    activeTabPath: () => session.currentState().tabStrip.activeTab()?.location.displayPath,
    folders,
    specProjects,
    listenerCount,
    turnSpecViewer,
    showDefaultWorkspace,
    snapshot,
  };
}

async function startWindow(options: WindowOptions = {}) {
  const opened = openWindow(options);
  await opened.controller.start();
  await settled();
  return opened;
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
    const before = await startWindow({ saved });
    await showSpecWorkspace(before);
    before.turnSpecViewer(false);
    await before.controller.saveNow();
    before.controller.stop();

    const after = await startWindow({ saved });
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

const STARTUP_PATH = 'C:\\Notes\\readme.md';

/** Reads of one path that end only when the test says so. */
function holdReadsOf(documentFiles: InMemoryDocumentFiles, heldPath: string): (() => void)[] {
  const open = documentFiles.open.bind(documentFiles);
  const heldReads: (() => void)[] = [];
  vi.spyOn(documentFiles, 'open').mockImplementation((path, encoding) => {
    if (path !== heldPath) return open(path, encoding);
    return new Promise((resolve, reject) => {
      heldReads.push(() => void open(path, encoding).then(resolve, reject));
    });
  });
  return heldReads;
}

/** Startup documents handed over only when the test says so. */
function holdStartupDocuments(requests: InMemoryDocumentRequests) {
  const take = requests.takeStartupDocuments.bind(requests);
  let release: (() => void) | undefined;
  const isReleased = new Promise<void>((resolve) => (release = resolve));
  vi.spyOn(requests, 'takeStartupDocuments').mockImplementation(() => isReleased.then(take));
  return { requests, release: () => release?.() };
}

function deltaSectionOf(snapshot: ViewerSnapshot | undefined): Element | null {
  const page = new DOMParser().parseFromString(snapshot?.activeDocument?.html ?? '', 'text/html');
  return page.querySelector('section.mdx-spec-delta-added');
}

describe('the Spec viewer code loads when its kind starts', () => {
  it('loads no Spec viewer code while its kind is off', async () => {
    const code = heldSpecViewerCode();

    await startWindow({ loadSpecViewerCode: code.load });

    expect(code.imports).toEqual([]);
  });

  it('a Spec viewer stopped while its code loads leaves no listener or watch behind', async () => {
    const code = heldSpecViewerCode();
    const started = await startWindow({ loadSpecViewerCode: code.load });
    await showSpecWorkspace(started);

    started.turnSpecViewer(false);
    await started.showDefaultWorkspace();
    for (const heldImport of code.imports) heldImport.finish();
    await settled();

    expect(started.listenerCount()).toBe(0);
    expect(started.specProjects.watchCalls).toEqual([]);
    expect(started.snapshot()?.specProjects).toBeUndefined();
  });

  it('starts one Spec viewer when it is stopped and started again while its code loads', async () => {
    const code = heldSpecViewerCode();
    const started = await startWindow({ loadSpecViewerCode: code.load });
    await showSpecWorkspace(started);
    started.turnSpecViewer(false);
    await started.showDefaultWorkspace();

    started.turnSpecViewer(true);
    for (const heldImport of code.imports) heldImport.finish();
    await settled();

    expect(code.imports).toHaveLength(1);
    expect(started.listenerCount()).toBe(1);
  });

  it('a failed load keeps the window working, says so and is tried again at the next start', async () => {
    const code = heldSpecViewerCode();
    const started = await startWindow({ loadSpecViewerCode: code.load });
    await showSpecWorkspace(started);
    code.imports[0]?.fail();
    await settled();
    const notice = started.snapshot()?.notice;

    await started.showDefaultWorkspace();
    started.turnSpecViewer(false);
    started.turnSpecViewer(true);
    code.imports[1]?.finish();
    await started.controller.execute({
      kind: 'switchWorkspace',
      workspaceId: started.session.workspaces()?.lastShownOfKind('specViewer')?.id ?? '',
    });
    await settled();

    expect(notice).toBe('MDX could not load the Spec viewer. Restart MDX to show its projects.');
    expect(code.imports).toHaveLength(2);
    expect(started.snapshot()?.specProjects?.roots).toHaveLength(1);
  });

  it('a restored Spec workspace shows its projects and spec documents once its code loads', async () => {
    const saved = { appState: new InMemoryAppState(), workspaceStore: new InMemoryWorkspaceStore() };
    const before = await startWindow({ saved });
    await showSpecWorkspace(before);
    await before.controller.openDocuments([DELTA_PATH]);
    await before.controller.saveNow();
    before.controller.stop();
    const code = heldSpecViewerCode();
    const after = await startWindow({ saved, loadSpecViewerCode: code.load });
    const isShownBeforeLoad = after.session.shownWorkspace()?.kindId === 'specViewer';

    for (const heldImport of code.imports) heldImport.finish();
    await settled();

    expect(isShownBeforeLoad).toBe(true);
    expect(after.snapshot()?.specProjects?.roots).toHaveLength(1);
    expect(deltaSectionOf(after.snapshot())?.getAttribute('aria-label')).toBe('Added');
  });

  it('keeps the startup document active when the code loads while the restored document is still read', async () => {
    const saved = { appState: new InMemoryAppState(), workspaceStore: new InMemoryWorkspaceStore() };
    const before = await startWindow({ saved });
    await showSpecWorkspace(before);
    await before.controller.openDocuments([DELTA_PATH]);
    await before.controller.saveNow();
    before.controller.stop();
    const code = heldSpecViewerCode();
    const documentFiles = new InMemoryDocumentFiles({ [DELTA_PATH]: DELTA, [STARTUP_PATH]: '# Readme' });
    const heldReads = holdReadsOf(documentFiles, DELTA_PATH);
    const startup = holdStartupDocuments(new InMemoryDocumentRequests([STARTUP_PATH]));
    const after = openWindow({
      saved,
      loadSpecViewerCode: code.load,
      requests: startup.requests,
      documentFiles,
    });

    const starting = after.controller.start();
    await settled();
    for (const heldImport of code.imports) heldImport.finish();
    await settled();
    startup.release();
    await settled();
    for (const finishRead of heldReads) finishRead();
    await starting;
    await settled();

    expect(after.activeTabPath()).toBe(STARTUP_PATH);
  });
});
