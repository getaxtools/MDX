import { WorkspaceKindsState, type SidebarView, type WorkspaceKind } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ActivityBar from './ActivityBar.svelte';

function renderActivityBar({
  isSidebarVisible = true,
  sidebarView = 'explorer',
}: { isSidebarVisible?: boolean; sidebarView?: SidebarView } = {}) {
  const onCommand = vi.fn();
  render(ActivityBar, { isSidebarVisible, sidebarView, translator: createTranslator(), onCommand });
  return { onCommand };
}

describe('ActivityBar', () => {
  it('the home button opens the workspace kinds page', async () => {
    const { onCommand } = renderActivityBar();
    const home = screen.getByRole('button', { name: 'Workspace kinds' });

    await userEvent.click(home);

    expect(home.getAttribute('aria-pressed')).toBe('false');
    expect(onCommand).toHaveBeenCalledWith({ kind: 'showWorkspaceKindsPage' });
  });

  it('the home button is pressed while the kinds page is shown and closes it', async () => {
    const onCommand = vi.fn();
    render(ActivityBar, {
      isSidebarVisible: true,
      isWorkspaceKindsPageShown: true,
      translator: createTranslator(),
      onCommand,
    });
    const home = screen.getByRole('button', { name: 'Workspace kinds' });

    await userEvent.click(home);

    expect(home.getAttribute('aria-pressed')).toBe('true');
    expect(onCommand).toHaveBeenCalledWith({ kind: 'closeWorkspaceKindsPage' });
  });

  it('shows whether the sidebar and the outline are open', () => {
    renderActivityBar({ isSidebarVisible: true });

    expect(screen.getByRole('button', { name: 'Explorer' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Outline' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('shows the Outline as the pressed side bar view while it is shown', () => {
    renderActivityBar({ isSidebarVisible: true, sidebarView: 'outline' });

    expect(screen.getByRole('button', { name: 'Outline' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Explorer' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('opens Find in Folders and closes it again when it is shown', async () => {
    const onCommand = vi.fn();
    render(ActivityBar, {
      isSidebarVisible: true,
      sidebarView: 'search',
      translator: createTranslator(),
      onCommand,
    });
    const search = screen.getByRole('button', { name: 'Search' });

    await userEvent.click(search);

    expect(search.getAttribute('aria-pressed')).toBe('true');
    expect(search.title).toBe('Search (Ctrl+Shift+F)');
    expect(screen.getByRole('button', { name: 'Explorer' }).getAttribute('aria-pressed')).toBe('false');
    expect(onCommand).toHaveBeenCalledWith({ kind: 'toggleSidebarView', sidebarView: 'search' });
  });

  it('shows and hides the prompt injection panel, pressed while it is shown', async () => {
    const { onCommand } = renderActivityBar({ sidebarView: 'promptInjection' });
    const button = screen.getByRole('button', { name: 'Prompt injection check' });

    await userEvent.click(button);

    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(onCommand).toHaveBeenCalledWith({ kind: 'toggleSidebarView', sidebarView: 'promptInjection' });
  });

  it('mentions the shortcut in the tooltip', () => {
    renderActivityBar();

    expect(screen.getByRole('button', { name: 'Explorer' }).title).toBe('Explorer (Ctrl+Shift+E)');
  });

  it('shows and hides the sidebar and the outline, and opens Settings and the keyboard shortcuts', async () => {
    const { onCommand } = renderActivityBar();

    await userEvent.click(screen.getByRole('button', { name: 'Explorer' }));
    await userEvent.click(screen.getByRole('button', { name: 'Outline' }));
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keyboard Shortcuts' }));

    expect(onCommand.mock.calls).toEqual([
      [{ kind: 'toggleSidebarView', sidebarView: 'explorer' }],
      [{ kind: 'toggleOutline' }],
      [{ kind: 'showSettings' }],
      [{ kind: 'showKeyboardShortcuts' }],
    ]);
  });

  describe('with the kind group', () => {
    const NOTES_BUILT: readonly WorkspaceKind[] = [
      { id: 'markdownViewer', availability: 'built' },
      { id: 'notes', availability: 'built' },
      { id: 'specViewer', availability: 'planned' },
    ];

    function renderWithKinds() {
      const kinds = WorkspaceKindsState.fromSaved(
        { enabledKindIds: ['markdownViewer', 'notes'], activeKindId: 'markdownViewer' },
        NOTES_BUILT,
      );
      render(ActivityBar, {
        isSidebarVisible: true,
        sidebarView: 'outline',
        kinds,
        translator: createTranslator(),
        onCommand: vi.fn(),
      });
    }

    it('puts the kind group above the view buttons', () => {
      renderWithKinds();

      const panels = screen.getByRole('navigation', { name: 'Panels' });
      const names = [...panels.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'));

      expect(names.slice(0, 5)).toEqual([
        'Workspace kinds',
        'Markdown viewer',
        'Notes',
        'Choose workspace kinds',
        'Explorer',
      ]);
    });

    it('existing view buttons keep their pressed states below the kind group', () => {
      renderWithKinds();

      expect(screen.getByRole('button', { name: 'Markdown viewer' }).getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(screen.getByRole('button', { name: 'Outline' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: 'Explorer' }).getAttribute('aria-pressed')).toBe('false');
    });
  });

  it('is one region that F6 moves to', () => {
    renderActivityBar();

    expect(screen.getByRole('navigation', { name: 'Panels' }).hasAttribute('data-focus-region')).toBe(true);
  });
});
