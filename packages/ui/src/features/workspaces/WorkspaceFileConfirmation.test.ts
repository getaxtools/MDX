import { createTranslator } from '@mdx/i18n';
import { InMemoryDocumentFiles } from '@mdx/platform';
import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PendingWorkspaceFile } from './WorkspaceFileActions';
import WorkspaceFileConfirmation from './WorkspaceFileConfirmation.svelte';

const location = (path: string) => InMemoryDocumentFiles.locationOf(path);

function pendingFile(change: Partial<PendingWorkspaceFile> = {}): PendingWorkspaceFile {
  return {
    path: 'D:\\team\\handbook.mdxworkspace',
    workspace: {
      name: 'Handbook',
      kindId: 'markdownViewer',
      icon: null,
      colour: null,
      roots: [location('D:\\team\\docs'), location('E:\\shared')],
      favourites: [{ location: location('D:\\team\\notes.md'), kind: 'file' }],
      favouriteGroups: [],
      settingsOverrides: {},
    },
    isKindDisabled: false,
    ...change,
  };
}

function renderConfirmation(pending = pendingFile()) {
  const onOpen = vi.fn();
  const onCancel = vi.fn();
  render(WorkspaceFileConfirmation, { pending, translator: createTranslator(), onOpen, onCancel });
  return { onOpen, onCancel };
}

describe('WorkspaceFileConfirmation', () => {
  it('shows the name, the kind and every folder and file that would become readable', () => {
    renderConfirmation();

    const list = screen.getByRole('list', { name: 'MDX will be able to read these folders and files:' });

    expect(screen.getByRole('dialog', { name: 'Open the workspace Handbook?' })).toBeTruthy();
    expect(screen.getByText('Kind: Markdown viewer')).toBeTruthy();
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['D:\\team\\docs', 'E:\\shared', 'D:\\team\\notes.md']);
  });

  it('opens in the shared frame with focus on cancel and open as the primary', () => {
    renderConfirmation();

    const close = screen.getByRole('button', { name: 'Close' });

    expect(close.closest('header')).not.toBeNull();
    expect(close.title).toBe('Close (Esc)');
    expect(
      screen
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent.trim()),
    ).toEqual(['Close', 'Cancel', 'Open']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('a stray enter cancels instead of making the folders readable', async () => {
    const { onOpen, onCancel } = renderConfirmation();

    await userEvent.keyboard('{Enter}');

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('enter in the list does not open', async () => {
    const { onOpen } = renderConfirmation();

    screen.getByRole('region', { name: 'Open the workspace Handbook?' }).focus();
    await userEvent.keyboard('{Enter}');

    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens only when asked, and Cancel creates nothing', async () => {
    const { onOpen, onCancel } = renderConfirmation();

    const cancelButton = screen.getAllByRole('button', { name: 'Cancel' }).at(-1);
    if (!cancelButton) throw new Error('the dialog has no Cancel button');
    await userEvent.click(cancelButton);

    expect(onCancel).toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('offers to turn on a turned-off kind', async () => {
    const { onOpen } = renderConfirmation(
      pendingFile({ isKindDisabled: true, workspace: { ...pendingFile().workspace, kindId: 'notes' } }),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Turn On Notes and Open' }));

    expect(onOpen).toHaveBeenCalled();
  });

  it('lists web favourites apart from what becomes readable, by the address that would be requested', () => {
    const web = {
      canonicalKey: 'https://example.org/%D0%B3uide.md',
      displayPath: 'https://example.org/гuide.md',
      fileName: 'guide.md',
    };
    renderConfirmation(
      pendingFile({
        workspace: { ...pendingFile().workspace, roots: [], favourites: [{ location: web, kind: 'file' }] },
      }),
    );

    const list = screen.getByRole('list', {
      name: 'It also adds these web addresses to your favourites. Nothing is requested until you open one:',
    });

    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['https://example.org/%D0%B3uide.md']);
    expect(screen.getByText('This workspace lists no folders or files.')).toBeTruthy();
  });

  it('lists a path that the file names twice only once', () => {
    const twice = [location('E:\\shared'), location('E:\\shared')];

    renderConfirmation(
      pendingFile({ workspace: { ...pendingFile().workspace, roots: twice, favourites: [] } }),
    );

    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['E:\\shared']);
  });

  it('says when a workspace makes nothing readable', () => {
    renderConfirmation(pendingFile({ workspace: { ...pendingFile().workspace, roots: [], favourites: [] } }));

    expect(screen.getByText('This workspace lists no folders or files.')).toBeTruthy();
  });
});
