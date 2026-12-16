import { ViewerSession, WorkspaceKindsState, type WorkspaceKind } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryNotesLocations,
  InMemoryWorkspaceStore,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import type * as NotesCode from '../notes/notesCode';
import ViewerApp from './ViewerApp.svelte';
import { ViewerController } from './ViewerController';

const GUIDE = 'C:\\Docs\\Guide.md';
const NOTES_BUILT: readonly WorkspaceKind[] = [
  { id: 'markdownViewer', availability: 'built' },
  { id: 'notes', availability: 'built' },
  { id: 'specViewer', availability: 'planned' },
];

async function renderViewerWithTwoKinds() {
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles({ [GUIDE]: '# Guide\n\nWelcome.' }),
    appState: new InMemoryAppState(),
    now: () => 0,
  });
  const translator = createTranslator();
  let loadedNotesCode: Promise<typeof NotesCode> | undefined;
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests([GUIDE]),
    renderer: createMarkdownRenderer({ window }),
    translator,
    loadNotesCode: () => {
      loadedNotesCode = import('../notes/notesCode');
      return loadedNotesCode;
    },
  });
  await controller.start();
  session.updateWorkspaceKinds(() =>
    WorkspaceKindsState.fromSaved(
      { enabledKindIds: ['markdownViewer', 'notes'], activeKindId: 'markdownViewer' },
      NOTES_BUILT,
    ),
  );
  render(ViewerApp, {
    controller,
    translator,
    platform: 'windows',
    appInfo: { version: '1.0.0', dataFolder: 'C:\\Data' },
  });
  await screen.findByRole('heading', { name: 'Guide' });
  await loadedNotesCode;
  return { controller };
}

async function renderViewerOnTheStartPage() {
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles({}),
    appState: new InMemoryAppState(),
    now: () => 0,
  });
  const translator = createTranslator();
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests([]),
    renderer: createMarkdownRenderer({ window }),
    translator,
  });
  await controller.start();
  render(ViewerApp, {
    controller,
    translator,
    platform: 'windows',
    appInfo: { version: '1.0.0', dataFolder: 'C:\\Data' },
  });
  await screen.findByRole('main', { name: 'Welcome' });
  return { controller };
}

/** Shows the notes workspace Journal, with Guide open in the Default workspace. */
async function renderViewerInJournal() {
  let nextId = 0;
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles({ [GUIDE]: '# Guide\n\nWelcome.' }),
    appState: new InMemoryAppState(),
    workspaceStore: new InMemoryWorkspaceStore(),
    kindRegistry: NOTES_BUILT,
    now: () => 0,
    createId: () => `workspace-${String((nextId += 1))}`,
  });
  const translator = createTranslator();
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests([GUIDE]),
    renderer: createMarkdownRenderer({ window }),
    translator,
    notesLocations: new InMemoryNotesLocations(),
  });
  await controller.start();
  session.updateWorkspaceKinds(() =>
    WorkspaceKindsState.fromSaved(
      { enabledKindIds: ['markdownViewer', 'notes'], activeKindId: 'markdownViewer' },
      NOTES_BUILT,
    ),
  );
  await controller.execute({
    kind: 'createWorkspace',
    name: 'Journal',
    kindId: 'notes',
    notesLocationPath: 'C:\\Notes',
  });
  render(ViewerApp, {
    controller,
    translator,
    platform: 'windows',
    appInfo: { version: '1.0.0', dataFolder: 'C:\\Data' },
  });
  await tick();
  return { controller };
}

async function renderViewerOnKindsPage() {
  const { controller } = await renderViewerWithTwoKinds();
  await controller.execute({ kind: 'showWorkspaceKindsPage' });
  await tick();
  return { controller };
}

function kindsPage() {
  return screen.queryByRole('main', { name: 'Workspace kinds' });
}

function onKindsPage() {
  return within(screen.getByRole('main', { name: 'Workspace kinds' }));
}

function appNotice(): string {
  const pageStatus = onKindsPage().getByRole('status');
  const notices = screen.getAllByRole('status').filter((status) => status !== pageStatus);
  return notices.map((status) => status.textContent.trim()).join('');
}

describe('ViewerApp workspace kinds page', () => {
  it('choose workspace kinds in the command palette opens the kinds page', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    await renderViewerWithTwoKinds();

    await userEvent.keyboard('{Control>}{Shift>}P{/Shift}{/Control}');
    await screen.findByRole('dialog', { name: 'Command palette' });
    await userEvent.keyboard('>choose workspace kinds');
    await userEvent.click(await screen.findByRole('option', { name: /Choose Workspace Kinds/ }));

    const page = await screen.findByRole('main', { name: 'Workspace kinds' });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
    await waitFor(() => expect(globalThis.document.activeElement).toBe(page));
  });

  it('shows the kinds page in place of the document, without the tabs or the document toolbar', async () => {
    await renderViewerOnKindsPage();

    expect(kindsPage()).not.toBeNull();
    expect(screen.queryByRole('heading', { name: 'Guide' })).toBeNull();
    expect(screen.queryByRole('tablist', { name: 'Open documents' })).toBeNull();
    expect(screen.queryByRole('toolbar', { name: 'Document actions' })).toBeNull();
  });

  it('keeps the app notice and the status bar while the kinds page is shown', async () => {
    const { controller } = await renderViewerOnKindsPage();

    await controller.execute({ kind: 'switchWorkspaceKind', kindId: 'notes' });

    await waitFor(() => expect(appNotice()).toContain('Showing Notes.'));
    expect(screen.getByRole('contentinfo', { name: 'Document information' })).toBeTruthy();
  });

  it('showing the kinds page puts the focus on the page', async () => {
    await renderViewerOnKindsPage();

    expect(globalThis.document.activeElement).toBe(kindsPage());
  });

  it('esc on the page closes it and puts the focus back in the document', async () => {
    await renderViewerOnKindsPage();
    onKindsPage().getByRole('button', { name: 'Markdown viewer' }).focus();

    await userEvent.keyboard('{Escape}');

    await screen.findByRole('heading', { name: 'Guide' });
    expect(kindsPage()).toBeNull();
    expect(globalThis.document.activeElement?.closest('.reading-area')).not.toBeNull();
  });

  it('the home button in the activity bar opens the kinds page and closes it again', async () => {
    await renderViewerWithTwoKinds();
    const home = screen.getByRole('button', { name: 'Workspace kinds' });

    await userEvent.click(home);
    await screen.findByRole('main', { name: 'Workspace kinds' });
    expect(home.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(home);

    await screen.findByRole('heading', { name: 'Guide' });
    expect(kindsPage()).toBeNull();
    expect(globalThis.document.activeElement?.closest('.reading-area')).not.toBeNull();
  });

  it('the back button on the page goes back to the open document', async () => {
    await renderViewerOnKindsPage();

    await userEvent.click(onKindsPage().getByRole('button', { name: 'Back to document' }));

    await screen.findByRole('heading', { name: 'Guide' });
    expect(kindsPage()).toBeNull();
  });

  it('the back button on a page opened from the start page goes back to Welcome', async () => {
    await renderViewerOnTheStartPage();
    await userEvent.click(screen.getByRole('button', { name: 'Workspace kinds…' }));

    await userEvent.click(onKindsPage().getByRole('button', { name: 'Back to Welcome' }));

    const link = await screen.findByRole('button', { name: 'Workspace kinds…' });
    expect(globalThis.document.activeElement).toBe(link);
  });

  it('esc on a kinds page opened from the start page puts the focus back on its link', async () => {
    await renderViewerOnTheStartPage();
    await userEvent.click(screen.getByRole('button', { name: 'Workspace kinds…' }));
    await screen.findByRole('main', { name: 'Workspace kinds' });

    await userEvent.keyboard('{Escape}');

    const link = await screen.findByRole('button', { name: 'Workspace kinds…' });
    expect(globalThis.document.activeElement).toBe(link);
  });

  it('esc on a kinds page opened another way after the start page link does not focus the link', async () => {
    const { controller } = await renderViewerOnTheStartPage();
    await userEvent.click(screen.getByRole('button', { name: 'Workspace kinds…' }));
    await screen.findByRole('main', { name: 'Workspace kinds' });
    await controller.execute({ kind: 'closeWorkspaceKindsPage' });
    await controller.execute({ kind: 'showWorkspaceKindsPage' });
    await screen.findByRole('main', { name: 'Workspace kinds' });

    await userEvent.keyboard('{Escape}');

    const link = await screen.findByRole('button', { name: 'Workspace kinds…' });
    expect(globalThis.document.activeElement).not.toBe(link);
  });

  it('esc with nothing focused closes the page', async () => {
    await renderViewerOnKindsPage();
    (globalThis.document.activeElement as HTMLElement | null)?.blur();

    await userEvent.keyboard('{Escape}');

    await screen.findByRole('heading', { name: 'Guide' });
    expect(kindsPage()).toBeNull();
  });

  it('esc closes a dialog open over the page and leaves the page shown', async () => {
    const { controller } = await renderViewerOnKindsPage();
    await controller.execute({ kind: 'showAbout' });
    await screen.findByRole('dialog', { name: /About/ });

    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog', { name: /About/ })).toBeNull();
    expect(kindsPage()).not.toBeNull();
  });

  it('esc with the focus lost from a dialog over the page leaves the page shown', async () => {
    const { controller } = await renderViewerOnKindsPage();
    await controller.execute({ kind: 'showAbout' });
    await screen.findByRole('dialog', { name: /About/ });
    (globalThis.document.activeElement as HTMLElement | null)?.blur();

    await userEvent.keyboard('{Escape}');

    expect(kindsPage()).not.toBeNull();
  });

  it('the page shows the control wheel shortcut as changed in settings', async () => {
    const { controller } = await renderViewerOnKindsPage();

    await controller.execute({
      kind: 'setShortcut',
      commandId: 'toggleControlWheel',
      combination: ['ctrl', 'shift', 'J'],
    });
    await tick();

    expect(screen.getByRole('button', { name: /Show control wheel/ }).textContent).toContain('Ctrl+Shift+J');
  });

  it('opening another kind from the page puts the focus in its reading area', async () => {
    const { controller } = await renderViewerInJournal();
    await controller.execute({ kind: 'showWorkspaceKindsPage' });
    await tick();

    await userEvent.click(onKindsPage().getByRole('button', { name: 'Open Markdown viewer' }));

    await screen.findByRole('heading', { name: 'Guide' });
    await waitFor(() => {
      const focused = globalThis.document.activeElement;
      expect(focused?.isConnected).toBe(true);
      expect(focused?.closest('.reading-area')).not.toBeNull();
    });
  });

  it('a kind chosen on the page is announced by the page only', async () => {
    await renderViewerOnKindsPage();

    await userEvent.click(onKindsPage().getByRole('button', { name: 'Notes' }));

    await onKindsPage().findByText('Showing Notes.');
    expect(appNotice()).toBe('');
  });
});
