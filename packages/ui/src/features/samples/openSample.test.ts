import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import { InMemoryAppState, InMemoryDocumentFiles, InMemoryDocumentRequests } from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import * as sampleDocuments from './sampleDocuments';

const { loadSampleText } = sampleDocuments;

const SAVED_PATH = 'C:\\Docs\\My math.md';

async function startViewer() {
  const documentFiles = new InMemoryDocumentFiles();
  const session = new ViewerSession({ documentFiles, appState: new InMemoryAppState(), now: () => 1_000 });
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
  const tabNames = () =>
    session
      .currentState()
      .tabStrip.tabs()
      .map((tab) => tab.location.fileName);
  return { controller, session, documentFiles, snapshot, tabNames };
}

async function viewerShowingTheMathSample() {
  const viewer = await startViewer();
  await viewer.controller.execute({ kind: 'openSample', sample: 'math' });
  const key = viewer.session.currentState().tabStrip.activeTab()?.location.canonicalKey ?? '';
  return { ...viewer, key };
}

describe('opening a sample', () => {
  it('shows the sample in a new unsaved tab, in the preview', async () => {
    const { snapshot, tabNames } = await viewerShowingTheMathSample();

    expect(tabNames()).toEqual(['Sample - Math.md']);
    expect(snapshot().activeDocument).toMatchObject({
      isUntitled: true,
      source: await loadSampleText('math'),
    });
    expect(snapshot().isActiveDocumentEditing).not.toBe(true);
  });

  it('closes a sample that was not edited without asking', async () => {
    const { controller, snapshot, tabNames, key } = await viewerShowingTheMathSample();

    controller.closeTab(key);

    expect(snapshot().unsavedChanges).toBeUndefined();
    expect(tabNames()).toEqual([]);
  });

  it('asks before closing a sample the user edited', async () => {
    const { controller, snapshot, tabNames, key } = await viewerShowingTheMathSample();
    await controller.execute({ kind: 'toggleEditing' });
    controller.updateEditedText(key, '# My own notes');

    controller.closeTab(key);

    expect(snapshot().unsavedChanges?.fileNames).toEqual(['Sample - Math.md']);
    expect(tabNames()).toEqual(['Sample - Math.md']);
  });

  it('asks where to save a sample that was not edited, on Save', async () => {
    const { controller, documentFiles, tabNames } = await viewerShowingTheMathSample();
    documentFiles.saveAsChoices.push(SAVED_PATH);

    await controller.execute({ kind: 'saveDocument' });

    expect(documentFiles.savedSources).toEqual([
      { kind: 'text', text: await loadSampleText('math'), fileName: 'Sample - Math.md' },
    ]);
    expect(tabNames()).toEqual(['My math.md']);
  });

  it('closes the window over a sample that was not edited without asking', async () => {
    const { controller, snapshot } = await viewerShowingTheMathSample();

    await expect(controller.confirmClosingWindow()).resolves.toBe(true);

    expect(snapshot().unsavedChanges).toBeUndefined();
  });

  it('asks before closing the window over a sample the user edited', async () => {
    const { controller, snapshot, key } = await viewerShowingTheMathSample();
    await controller.execute({ kind: 'toggleEditing' });
    controller.updateEditedText(key, '# My own notes');

    const closing = controller.confirmClosingWindow();

    expect(snapshot().unsavedChanges?.fileNames).toEqual(['Sample - Math.md']);
    await controller.answerUnsavedChanges('cancel');
    await expect(closing).resolves.toBe(false);
  });

  it.each(['saveDocument', 'saveAllDocuments'] as const)(
    'saves what the user wrote over a sample on %s',
    async (kind) => {
      const { controller, documentFiles, key } = await viewerShowingTheMathSample();
      await controller.execute({ kind: 'toggleEditing' });
      controller.updateEditedText(key, '# My own notes');
      documentFiles.saveAsChoices.push(SAVED_PATH);

      await controller.execute({ kind });

      expect(documentFiles.savedSources).toEqual([
        { kind: 'text', text: '# My own notes', fileName: 'Sample - Math.md' },
      ]);
    },
  );

  it('says so and opens no tab when a sample cannot be read', async () => {
    const { controller, snapshot, tabNames } = await startViewer();
    const reading = vi.spyOn(sampleDocuments, 'loadSampleText').mockRejectedValueOnce(new Error('gone'));

    await controller.execute({ kind: 'openSample', sample: 'math' });
    reading.mockRestore();

    expect(snapshot().notice).toBe('The sample could not be opened.');
    expect(tabNames()).toEqual([]);
  });

  it('leaves a sample that was not edited alone on Save All', async () => {
    const { controller, documentFiles } = await viewerShowingTheMathSample();

    await controller.execute({ kind: 'saveAllDocuments' });

    expect(documentFiles.savedSources).toEqual([]);
  });
});
