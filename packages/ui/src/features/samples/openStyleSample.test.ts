import { ViewerSession, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryWorkspaceStore,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import * as sampleDocuments from './sampleDocuments';

const STYLE_KEPT = 'This style could not be undone here, so it was left as it is.';

async function startViewer() {
  let nextId = 0;
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles(),
    appState: new InMemoryAppState(),
    workspaceStore: new InMemoryWorkspaceStore(),
    kindRegistry: workspaceKindsFor({ allowsPlannedKindPreview: false }),
    now: () => 1_000,
    createId: () => `workspace-${String((nextId += 1))}`,
  });
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests(),
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  const snapshot = () => {
    if (!latest) throw new Error('no snapshot published');
    return latest;
  };
  const typography = () => session.currentState().viewSettings.typography;
  const activeFileName = () => session.currentState().tabStrip.activeTab()?.location.fileName;
  const undo = async () => {
    const [action] = snapshot().noticeActions ?? [];
    if (!action) throw new Error('the notice offers nothing');
    await controller.runNoticeAction(action);
  };
  return { controller, session, snapshot, typography, activeFileName, undo };
}

describe('opening a document style sample', () => {
  it('shows the sample in the chosen style and says that the style changed', async () => {
    const { controller, snapshot, typography, activeFileName } = await startViewer();

    await controller.execute({ kind: 'openStyleSample', typography: 'book' });

    expect(activeFileName()).toBe('Sample - Document Styles.md');
    expect(typography()).toBe('book');
    expect(snapshot().notice).toBe('Document style changed to Book');
    expect(snapshot().noticeActions?.map((action) => action.label)).toEqual(['Undo']);
  });

  it('restores the previous style on Undo', async () => {
    const { controller, typography, undo } = await startViewer();
    await controller.execute({ kind: 'openStyleSample', typography: 'academic' });

    await undo();

    expect(typography()).toBe('github');
  });

  it('says nothing about the style when it is already the chosen one', async () => {
    const { controller, snapshot, typography } = await startViewer();

    await controller.execute({ kind: 'openStyleSample', typography: 'github' });

    expect(typography()).toBe('github');
    expect(snapshot().notice).toBeUndefined();
  });

  async function bookSampleWithItsUndo(viewer: Awaited<ReturnType<typeof startViewer>>) {
    await viewer.controller.execute({ kind: 'openStyleSample', typography: 'book' });
    const [offeredUndo] = viewer.snapshot().noticeActions ?? [];
    if (!offeredUndo) throw new Error('the notice offers nothing');
    return () => viewer.controller.runNoticeAction(offeredUndo);
  }

  async function showWorkspace(viewer: Awaited<ReturnType<typeof startViewer>>, name: string) {
    await viewer.controller.execute({ kind: 'createWorkspace', name, kindId: 'markdownViewer' });
    await vi.waitFor(() => expect(viewer.session.shownWorkspace()?.name).toBe(name));
  }

  it('restores the app setting on Undo from another workspace that follows it', async () => {
    const viewer = await startViewer();
    const undoBook = await bookSampleWithItsUndo(viewer);
    await showWorkspace(viewer, 'Docs');

    await undoBook();

    expect(viewer.typography()).toBe('github');
  });

  it('keeps a style chosen by hand after the sample, and says so', async () => {
    const viewer = await startViewer();
    const undoBook = await bookSampleWithItsUndo(viewer);
    await viewer.controller.execute({ kind: 'setTypography', typography: 'academic' });

    await undoBook();

    expect(viewer.typography()).toBe('academic');
    expect(viewer.snapshot().notice).toBe(STYLE_KEPT);
  });

  it('restores only the override of a workspace that overrides the style', async () => {
    const viewer = await startViewer();
    await showWorkspace(viewer, 'Docs');
    viewer.session.setWorkspaceOverride('typography', true);
    const undoBook = await bookSampleWithItsUndo(viewer);

    await undoBook();

    expect(viewer.typography()).toBe('github');
    viewer.session.setWorkspaceOverride('typography', false);
    expect(viewer.typography()).toBe('github');
  });

  it('leaves the app setting alone when the override the sample changed was turned off', async () => {
    const viewer = await startViewer();
    await showWorkspace(viewer, 'Docs');
    await viewer.controller.execute({ kind: 'setTypography', typography: 'academic' });
    viewer.session.setWorkspaceOverride('typography', true);
    const undoBook = await bookSampleWithItsUndo(viewer);
    viewer.session.setWorkspaceOverride('typography', false);

    await undoBook();

    expect(viewer.typography()).toBe('academic');
    expect(viewer.snapshot().notice).toBe(STYLE_KEPT);
  });

  it('leaves both settings alone when an override was started after the sample', async () => {
    const viewer = await startViewer();
    await showWorkspace(viewer, 'Docs');
    const undoBook = await bookSampleWithItsUndo(viewer);
    viewer.session.setWorkspaceOverride('typography', true);

    await undoBook();

    expect(viewer.typography()).toBe('book');
    viewer.session.setWorkspaceOverride('typography', false);
    expect(viewer.typography()).toBe('book');
  });

  it('leaves the override of another workspace alone, even one showing the same style', async () => {
    const viewer = await startViewer();
    await showWorkspace(viewer, 'Docs');
    viewer.session.setWorkspaceOverride('typography', true);
    const undoBook = await bookSampleWithItsUndo(viewer);
    await showWorkspace(viewer, 'Other');
    await viewer.controller.execute({ kind: 'setTypography', typography: 'book' });
    viewer.session.setWorkspaceOverride('typography', true);

    await undoBook();

    expect(viewer.typography()).toBe('book');
    expect(viewer.snapshot().notice).toBe(STYLE_KEPT);
  });

  it('restores the style of the sample before on Undo after a second sample', async () => {
    const viewer = await startViewer();
    await bookSampleWithItsUndo(viewer);
    await viewer.controller.execute({ kind: 'openStyleSample', typography: 'academic' });

    await viewer.undo();

    expect(viewer.typography()).toBe('book');
  });

  it('keeps the style when the sample cannot be read', async () => {
    const { controller, snapshot, typography } = await startViewer();
    const reading = vi.spyOn(sampleDocuments, 'loadSampleText').mockRejectedValueOnce(new Error('gone'));

    await controller.execute({ kind: 'openStyleSample', typography: 'book' });
    reading.mockRestore();

    expect(typography()).toBe('github');
    expect(snapshot().notice).toBe('The sample could not be opened.');
  });
});
