import { FavouritesList } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import { InMemoryDocumentFiles, type FolderListing, type PathStatus } from '@mdx/platform';
import { fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import FavouritesSection from './FavouritesSection.svelte';

const location = (path: string) => InMemoryDocumentFiles.locationOf(path);
const keyOf = (path: string) => location(path).canonicalKey;
const EMPTY_LISTING: FolderListing = { folders: [], documents: [] };

function renderFavourites(pathStatuses: ReadonlyMap<string, PathStatus> = new Map()) {
  const favourites = FavouritesList.empty()
    .add(location('Guide.md'), 'file')
    .add(location('Notes.md'), 'file');
  const onOpen = vi.fn();
  const onCommand = vi.fn();
  render(FavouritesSection, {
    favourites: favourites.favourites(),
    pathStatuses,
    translator: createTranslator(),
    onOpen,
    onCommand,
    onListFolder: () => Promise.resolve(EMPTY_LISTING),
    onOpenDocument: vi.fn(),
  });
  return { onOpen, onCommand };
}

describe('FavouritesSection', () => {
  it('marks a favourite whose file is missing or unreachable', () => {
    renderFavourites(new Map([[keyOf('Notes.md'), 'unreachable']]));

    expect(screen.getByRole('treeitem', { name: 'Notes.md (location unreachable)' })).toBeTruthy();
    expect(screen.getByRole('treeitem', { name: 'Guide.md' })).toBeTruthy();
  });

  it('web favourite: shows the globe marker and its readable address', () => {
    const webGuide = {
      canonicalKey: 'https://docs.example.org/caf%C3%A9.md',
      displayPath: 'https://docs.example.org/caf%C3%A9.md',
      fileName: 'café.md',
    };
    render(FavouritesSection, {
      favourites: FavouritesList.empty().add(webGuide, 'file').favourites(),
      pathStatuses: new Map(),
      translator: createTranslator(),
      onOpen: vi.fn(),
      onCommand: vi.fn(),
      onListFolder: () => Promise.resolve(EMPTY_LISTING),
      onOpenDocument: vi.fn(),
    });

    const entry = screen.getByRole('treeitem', { name: 'café.md (web document)' });

    expect(entry.querySelector('[data-icon="web"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(entry.title).toBe('https://docs.example.org/café.md\nWeb document from docs.example.org');
  });

  it('renames a favourite with F2, saving on Enter', async () => {
    const { onCommand } = renderFavourites();
    screen.getByRole('treeitem', { name: 'Guide.md' }).focus();

    await userEvent.keyboard('{F2}');
    const input = screen.getByRole('textbox', { name: 'New name for Guide.md' });
    await userEvent.clear(input);
    await userEvent.type(input, 'Team guide{Enter}');

    expect(onCommand).toHaveBeenCalledWith({
      kind: 'renameFavourite',
      canonicalKey: keyOf('Guide.md'),
      label: 'Team guide',
    });
  });

  it('cancels a rename with Escape', async () => {
    const { onCommand } = renderFavourites();
    screen.getByRole('treeitem', { name: 'Guide.md' }).focus();

    await userEvent.keyboard('{F2}{Escape}');

    expect(onCommand).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('moves a favourite down with Alt+ArrowDown', async () => {
    const { onCommand } = renderFavourites();
    screen.getByRole('treeitem', { name: 'Guide.md' }).focus();

    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');

    expect(onCommand).toHaveBeenCalledWith({
      kind: 'moveFavourite',
      canonicalKey: keyOf('Guide.md'),
      toIndex: 1,
    });
  });

  it('removes a favourite from its context menu', async () => {
    const { onCommand } = renderFavourites();

    await fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Notes.md' }), {
      clientX: 4,
      clientY: 4,
    });
    expect(screen.getByRole('menuitem', { name: 'Move Down' }).hasAttribute('disabled')).toBe(true);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove from Favourites' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'removeFavourite', canonicalKey: keyOf('Notes.md') });
  });

  it('opens a favourite from its context menu', async () => {
    const { onOpen } = renderFavourites();

    await fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Guide.md' }), {
      clientX: 4,
      clientY: 4,
    });
    await userEvent.click(screen.getByRole('menuitem', { name: 'Open' }));

    expect(onOpen).toHaveBeenCalledOnce();
  });
});

describe('FavouritesSection folders', () => {
  it('expands a folder favourite to list its documents and opens the chosen one', async () => {
    const favourites = FavouritesList.empty().add(location('C:\\Specs'), 'folder');
    const onOpenDocument = vi.fn();
    render(FavouritesSection, {
      favourites: favourites.favourites(),
      pathStatuses: new Map(),
      translator: createTranslator(),
      onOpen: vi.fn(),
      onCommand: vi.fn(),
      onListFolder: () => Promise.resolve({ folders: [], documents: [location('C:\\Specs\\Plan.md')] }),
      onOpenDocument,
    });
    const folder = screen.getByRole('treeitem', { name: 'Specs' });

    await userEvent.click(folder);
    await userEvent.click(await screen.findByRole('treeitem', { name: 'Plan.md' }));

    expect(folder.getAttribute('aria-expanded')).toBe('true');
    expect(onOpenDocument).toHaveBeenCalledWith('C:\\Specs\\Plan.md');
  });

  it('expands a subfolder to list its own documents', async () => {
    const listingsByFolder: Record<string, FolderListing> = {
      'C:\\Specs': { folders: [location('C:\\Specs\\docs')], documents: [location('C:\\Specs\\README.md')] },
      'C:\\Specs\\docs': { folders: [], documents: [location('C:\\Specs\\docs\\Plan.md')] },
    };
    const onOpenDocument = vi.fn();
    render(FavouritesSection, {
      favourites: FavouritesList.empty().add(location('C:\\Specs'), 'folder').favourites(),
      pathStatuses: new Map(),
      translator: createTranslator(),
      onOpen: vi.fn(),
      onCommand: vi.fn(),
      onListFolder: (folderPath: string) => Promise.resolve(listingsByFolder[folderPath] ?? EMPTY_LISTING),
      onOpenDocument,
    });

    await userEvent.click(screen.getByRole('treeitem', { name: 'Specs' }));
    const subfolder = await screen.findByRole('treeitem', { name: 'docs' });
    await userEvent.click(subfolder);
    await userEvent.click(await screen.findByRole('treeitem', { name: 'Plan.md' }));

    expect(subfolder.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('treeitem', { name: 'README.md' })).toBeTruthy();
    expect(onOpenDocument).toHaveBeenCalledWith('C:\\Specs\\docs\\Plan.md');
  });

  it('says when a folder has no subfolders or Markdown documents', async () => {
    render(FavouritesSection, {
      favourites: FavouritesList.empty().add(location('C:\\Empty'), 'folder').favourites(),
      pathStatuses: new Map(),
      translator: createTranslator(),
      onOpen: vi.fn(),
      onCommand: vi.fn(),
      onListFolder: () => Promise.resolve(EMPTY_LISTING),
      onOpenDocument: vi.fn(),
    });

    await userEvent.click(screen.getByRole('treeitem', { name: 'Empty' }));

    expect(await screen.findByText('No Markdown documents in this folder.')).toBeTruthy();
  });

  it('refreshes folder listings from a folder favourite or the header menu', async () => {
    const onCommand = vi.fn();
    render(FavouritesSection, {
      favourites: FavouritesList.empty().add(location('C:\\Specs'), 'folder').favourites(),
      pathStatuses: new Map(),
      translator: createTranslator(),
      onOpen: vi.fn(),
      onCommand,
      onListFolder: () => Promise.resolve(EMPTY_LISTING),
      onOpenDocument: vi.fn(),
    });

    await fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Specs' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Refresh' }));
    await userEvent.click(screen.getByRole('button', { name: 'Favourites actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Refresh Folders' }));

    expect(onCommand.mock.calls).toEqual([[{ kind: 'refreshFolders' }], [{ kind: 'refreshFolders' }]]);
  });
});

describe('FavouritesSection groups', () => {
  function renderGrouped() {
    const list = FavouritesList.empty()
      .add(location('Guide.md'), 'file')
      .add(location('Plan.md'), 'file')
      .add(location('Spec.md'), 'file')
      .createGroup('group-1', 'Work', keyOf('Plan.md'))
      .moveToGroup(keyOf('Spec.md'), 'group-1');
    const onCommand = vi.fn();
    render(FavouritesSection, {
      favourites: list.favourites(),
      groups: list.groups(),
      pathStatuses: new Map(),
      translator: createTranslator(),
      onOpen: vi.fn(),
      onCommand,
      onListFolder: () => Promise.resolve(EMPTY_LISTING),
      onOpenDocument: vi.fn(),
    });
    return { onCommand };
  }

  it('shows ungrouped favourites first and each group as a header that collapses', async () => {
    renderGrouped();
    const groupHeader = screen.getByRole('treeitem', { name: 'Work' });

    expect(groupHeader.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('treeitem', { name: 'Plan.md' })).toBeTruthy();
    await userEvent.click(groupHeader);

    expect(groupHeader.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('treeitem', { name: 'Plan.md' })).toBeNull();
  });

  it('moves a favourite into a group from its right-click menu', async () => {
    const { onCommand } = renderGrouped();

    await fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Guide.md' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move to Work' }));

    expect(onCommand).toHaveBeenCalledWith({
      kind: 'moveFavouriteToGroup',
      canonicalKey: keyOf('Guide.md'),
      groupId: 'group-1',
    });
  });

  it('creates a new group around a favourite and lets the user name it', async () => {
    const { onCommand } = renderGrouped();

    await fireEvent.contextMenu(screen.getByRole('treeitem', { name: 'Guide.md' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move to New Group' }));

    expect(onCommand).toHaveBeenCalledWith({
      kind: 'createFavouriteGroup',
      groupId: 'group-2',
      name: 'Group 2',
      canonicalKey: keyOf('Guide.md'),
    });
  });

  it('renames a group with F2 and removes it with Delete', async () => {
    const { onCommand } = renderGrouped();
    screen.getByRole('treeitem', { name: 'Work' }).focus();

    await userEvent.keyboard('{F2}');
    const input = screen.getByRole('textbox', { name: 'New name for the Work group' });
    await userEvent.clear(input);
    await userEvent.type(input, 'Projects{Enter}');
    screen.getByRole('treeitem', { name: 'Work' }).focus();
    await userEvent.keyboard('{Delete}');

    expect(onCommand).toHaveBeenCalledWith({
      kind: 'renameFavouriteGroup',
      groupId: 'group-1',
      name: 'Projects',
    });
    expect(onCommand).toHaveBeenCalledWith({ kind: 'removeFavouriteGroup', groupId: 'group-1' });
  });

  it('moves a favourite only within its group', async () => {
    const { onCommand } = renderGrouped();
    screen.getByRole('treeitem', { name: 'Plan.md' }).focus();

    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');

    expect(onCommand.mock.calls).toEqual([
      [{ kind: 'moveFavourite', canonicalKey: keyOf('Plan.md'), toIndex: 2 }],
    ]);
  });

  it('offers a new group, export and import from the Favourites heading', async () => {
    const { onCommand } = renderGrouped();

    await userEvent.click(screen.getByRole('button', { name: 'Favourites actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Export Favourites…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Favourites actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Import Favourites…' }));

    expect(onCommand.mock.calls).toEqual([[{ kind: 'exportFavourites' }], [{ kind: 'importFavourites' }]]);
  });
});
