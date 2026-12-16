import { ViewerSession } from '@mdx/core';
import { InMemoryAppState, InMemoryDocumentFiles, InMemoryRemoteDocuments } from '@mdx/platform';
import { describe, expect, it, vi } from 'vitest';
import { DocumentEditing } from './DocumentEditing';
import { EditingActions } from './EditingActions';

const GUIDE_KEY = 'https://docs.example.org/guide.md';

async function editingOfWebTab() {
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(GUIDE_KEY, {
    outcome: 'fetched',
    finalAddress: GUIDE_KEY,
    text: '# Guide\n\n## Usage\n',
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  });
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles({}),
    appState: new InMemoryAppState(),
    now: () => 0,
    remoteDocuments,
  });
  await session.openWebDocument(GUIDE_KEY, 'open-guide');
  const editing = new DocumentEditing();
  const callbacks = { onChange: vi.fn(), onConflict: vi.fn(), onEditingStarted: vi.fn() };
  return { actions: new EditingActions(session, editing, callbacks), editing, callbacks };
}

describe('EditingActions', () => {
  it('a web document is never opened in the editor', async () => {
    const { actions, editing, callbacks } = await editingOfWebTab();

    actions.startEditingActiveDocument();
    actions.editActiveDocumentFromStart();
    actions.toggleActiveDocument();
    actions.insertSnippet('- [ ] task');
    await actions.changeOutlineSection(2, 'promote');

    expect(editing.isEditing(GUIDE_KEY)).toBe(false);
    expect(editing.editedTextOf(GUIDE_KEY)).toBeUndefined();
    expect(callbacks.onEditingStarted).not.toHaveBeenCalled();
    expect(actions.editorRequest()).toBeUndefined();
  });
});
