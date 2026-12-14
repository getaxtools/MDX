<script lang="ts">
  import type { ExplorerSection, Favourite, FavouriteGroup, RecentFile } from '@mdx/core';
  import type { Translator } from '@mdx/i18n';
  import type { DocumentLocation, FolderListing, PathStatus } from '@mdx/platform';
  import FavouritesSection from '../favourites/FavouritesSection.svelte';
  import RecentFilesSection from '../recent-files/RecentFilesSection.svelte';
  import type { ViewerCommand } from '../viewer/viewerCommands';
  import { notesViews } from '../notes/notesViews';
  import type { NotesView } from '../notes/NotesActions';
  import type { ProtectedNotesView } from '../protected-notes/ProtectedNotesActions';
  import LazyView from '../lazy-panels/LazyView.svelte';
  import { specViewerViews } from '../spec-viewer/specViewerViews';
  import type { SpecProjectsView } from '../spec-viewer/SpecViewerActions';
  import { FolderTreeState } from '../folder-tree/FolderTreeState';
  import { NoteTreeMemory } from '../notes/NoteTreeMemory';
  import ExplorerFoldersSection from './ExplorerFoldersSection.svelte';
  import SectionResizer from './SectionResizer.svelte';

  interface Props {
    favourites: readonly Favourite[];
    favouriteGroups?: readonly FavouriteGroup[];
    explorerFolders?: readonly DocumentLocation[];
    recentFiles: readonly RecentFile[];
    collapsedSections?: readonly ExplorerSection[];
    sectionHeights?: Readonly<Partial<Record<ExplorerSection, number>>>;
    pathStatuses: ReadonlyMap<string, PathStatus>;
    translator: Translator;
    onOpenFavourite: (favourite: Favourite) => void;
    onOpenRecentFile: (recentFile: RecentFile) => void;
    onCommand: (command: ViewerCommand) => void;
    onListFolder: (folderPath: string) => Promise<FolderListing>;
    onOpenDocument: (documentPath: string) => void;
    folderRevisions?: ReadonlyMap<string, number>;
    onShowFolder?: (folderPath: string) => () => void;
    activeDocumentKey?: string | undefined;
    /** In a Notes workspace, the note tree takes the place of Folders. */
    notes?: NotesView | undefined;
    /** The protected section of the shown Notes workspace, under its note tree. */
    protectedNotes?: ProtectedNotesView | undefined;
    /** In a Spec viewer workspace, its spec projects take the place of Folders. */
    specProjects?: SpecProjectsView | undefined;
    onSectionLoadFailed?: () => void;
    isNoteDeletionConfirmed?: boolean;
    onNotesCommand?: (command: ViewerCommand) => Promise<void>;
    onListNoteFolder?: (folderPath: string) => Promise<FolderListing>;
    /** What the Folders section has expanded and read, kept while the side bar is hidden. */
    folderTreeState?: FolderTreeState;
    /** What the note tree has expanded and listed, kept while the side bar is hidden. */
    noteTreeMemory?: NoteTreeMemory;
  }

  const {
    favourites,
    favouriteGroups = [],
    explorerFolders = [],
    recentFiles,
    collapsedSections = [],
    sectionHeights = {},
    pathStatuses,
    translator,
    onOpenFavourite,
    onOpenRecentFile,
    onCommand,
    onListFolder,
    onOpenDocument,
    folderRevisions = new Map(),
    onShowFolder = () => () => undefined,
    activeDocumentKey,
    notes,
    protectedNotes,
    specProjects,
    onSectionLoadFailed = () => undefined,
    isNoteDeletionConfirmed = true,
    onNotesCommand = (command) => {
      onCommand(command);
      return Promise.resolve();
    },
    onListNoteFolder = onListFolder,
    folderTreeState = new FolderTreeState(),
    noteTreeMemory = new NoteTreeMemory(),
  }: Props = $props();

  const favouriteKeys = $derived(new Set(favourites.map((favourite) => favourite.location.canonicalKey)));

  function isExpanded(section: ExplorerSection): boolean {
    return !collapsedSections.includes(section);
  }

  const RESIZABLE_SECTIONS: readonly ExplorerSection[] = ['favourites', 'folders'];
  const SECTION_TITLE_KEYS = {
    favourites: 'favourites.sidebar.title',
    folders: 'explorer.folders.title',
    protectedNotes: 'protectedNotes.section.title',
    tags: 'notes.tags.title',
    recentFiles: 'recentFiles.title',
  } as const;
  const sectionSlots: Partial<Record<ExplorerSection, HTMLDivElement>> = $state({});
  let previewHeights: Partial<Record<ExplorerSection, number>> = $state({});

  function heightOf(section: ExplorerSection): string | undefined {
    if (!isExpanded(section) || !RESIZABLE_SECTIONS.includes(section)) return undefined;
    const heightPx = previewHeights[section] ?? sectionHeights[section];
    return heightPx === undefined ? undefined : `${String(heightPx)}px`;
  }

  function resize(section: ExplorerSection, heightPx: number) {
    previewHeights = { ...previewHeights, [section]: undefined };
    onCommand({ kind: 'resizeExplorerSection', section, heightPx });
  }

  function toggle(section: ExplorerSection) {
    onCommand({ kind: 'toggleExplorerSection', section });
  }
</script>

{#snippet divider(section: ExplorerSection)}
  {#if isExpanded(section)}
    <SectionResizer
      label={translator.translate('explorer.resizeSection', {
        section: translator.translate(SECTION_TITLE_KEYS[section]),
      })}
      measureHeight={() => sectionSlots[section]?.getBoundingClientRect().height ?? 0}
      onPreview={(heightPx: number) => (previewHeights = { ...previewHeights, [section]: heightPx })}
      onResize={(heightPx: number) => resize(section, heightPx)}
    />
  {:else}
    <div class="section-divider" aria-hidden="true"></div>
  {/if}
{/snippet}

<nav class="sidebar" data-focus-region aria-label={translator.translate('sidebar.label')}>
  <div class="section-slot" style:height={heightOf('favourites')} bind:this={sectionSlots.favourites}>
    <FavouritesSection
      {favourites}
      {activeDocumentKey}
      groups={favouriteGroups}
      {pathStatuses}
      {translator}
      onOpen={onOpenFavourite}
      {onCommand}
      {onListFolder}
      {onOpenDocument}
      {folderRevisions}
      {onShowFolder}
      isExpanded={isExpanded('favourites')}
      onToggleExpanded={() => toggle('favourites')}
    />
  </div>
  <!-- eslint-disable-next-line @typescript-eslint/no-confusing-void-expression -- rendering a snippet is not a value -->
  {@render divider('favourites')}
  <div class="section-slot" style:height={heightOf('folders')} bind:this={sectionSlots.folders}>
    {#if notes}
      <LazyView module={notesViews.noteTreeSection} onFailed={onSectionLoadFailed}>
        {#snippet children(NotesSection)}
          <NotesSection
            locationPath={notes.locationPath}
            revision={notes.revision}
            isDeletionConfirmed={isNoteDeletionConfirmed}
            {translator}
            isExpanded={isExpanded('folders')}
            onToggleExpanded={() => toggle('folders')}
            {folderRevisions}
            {activeDocumentKey}
            onListFolder={onListNoteFolder}
            {onShowFolder}
            {onOpenDocument}
            onCommand={onNotesCommand}
            canMoveIntoProtected={protectedNotes?.state === 'unlocked' &&
              protectedNotes.folderWarning === undefined}
            memory={noteTreeMemory}
          />
        {/snippet}
      </LazyView>
    {:else if specProjects}
      <LazyView module={specViewerViews.projectsSection} onFailed={onSectionLoadFailed}>
        {#snippet children(SpecProjectsSection)}
          <SpecProjectsSection
            roots={specProjects.roots}
            unreadableFolders={specProjects.unreadableFolders}
            {translator}
            isExpanded={isExpanded('folders')}
            onToggleExpanded={() => toggle('folders')}
            {onOpenDocument}
            onOpenDashboard={(rootKey: string, folder: string) =>
              onCommand({ kind: 'openSpecDashboard', rootKey, folder })}
            onOpenChange={(rootKey: string, changeFolder: string) =>
              onCommand({ kind: 'openSpecChange', rootKey, changeFolder })}
            onOpenFeature={(rootKey: string, featureFolder: string) =>
              onCommand({ kind: 'openSpecFeature', rootKey, featureFolder })}
            onFollowLink={(rootKey: string, linkPath: string) =>
              onCommand({ kind: 'followSpecLink', rootKey, linkPath })}
            onRefresh={() => onCommand({ kind: 'refreshSpecProjects' })}
            onCheckForInjection={() => onCommand({ kind: 'checkSpecProjects' })}
            injectionFindings={specProjects.injectionFindings}
            {activeDocumentKey}
          />
        {/snippet}
      </LazyView>
    {:else}
      <ExplorerFoldersSection
        folders={explorerFolders}
        {activeDocumentKey}
        {favouriteKeys}
        {pathStatuses}
        {translator}
        isExpanded={isExpanded('folders')}
        onToggleExpanded={() => toggle('folders')}
        {folderRevisions}
        {onListFolder}
        {onShowFolder}
        {onOpenDocument}
        {onCommand}
        treeState={folderTreeState}
      />
    {/if}
  </div>
  <!-- eslint-disable-next-line @typescript-eslint/no-confusing-void-expression -- rendering a snippet is not a value -->
  {@render divider('folders')}
  {#if notes && protectedNotes}
    <div class="section-slot">
      <LazyView module={notesViews.protectedSection} onFailed={onSectionLoadFailed}>
        {#snippet children(ProtectedNotesSection)}
          <ProtectedNotesSection
            view={protectedNotes}
            {translator}
            isExpanded={isExpanded('protectedNotes')}
            onToggleExpanded={() => toggle('protectedNotes')}
            {activeDocumentKey}
            onCommand={(command: ViewerCommand) => void onNotesCommand(command)}
          />
        {/snippet}
      </LazyView>
    </div>
    <div class="section-divider" aria-hidden="true"></div>
  {/if}
  {#if notes}
    <div class="section-slot">
      <LazyView module={notesViews.tagsSection} onFailed={onSectionLoadFailed}>
        {#snippet children(NoteTagsSection)}
          <NoteTagsSection
            tags={notes.tags}
            {translator}
            isExpanded={isExpanded('tags')}
            onToggleExpanded={() => toggle('tags')}
            onCommand={(command: ViewerCommand) => void onNotesCommand(command)}
          />
        {/snippet}
      </LazyView>
    </div>
    <div class="section-divider" aria-hidden="true"></div>
  {/if}
  <div class="section-slot">
    <RecentFilesSection
      {recentFiles}
      {pathStatuses}
      {translator}
      onOpen={onOpenRecentFile}
      {onCommand}
      isExpanded={isExpanded('recentFiles')}
      onToggleExpanded={() => toggle('recentFiles')}
    />
  </div>
</nav>

<style>
  .section-slot {
    flex: none;
    min-height: 0;
    padding: 0 var(--space-2);
    overflow-y: auto;
  }

  .section-divider {
    flex: none;
    height: 1px;
    margin-block: 4px;
    background: var(--color-border);
  }

  .sidebar {
    display: flex;
    flex-direction: column;
    padding: var(--space-1) 0;
    background: var(--color-surface);
    border-inline-end: 1px solid var(--color-border);
    overflow-y: auto;
  }

  .sidebar :global(h2) {
    margin: 0 var(--space-2) var(--space-1);
    font-size: var(--text-size-body);
    font-weight: 700;
    color: var(--color-text);
  }

  .sidebar :global(ul) {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .sidebar :global(li > [role='treeitem']),
  .sidebar :global(li > input) {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 28px;
    box-sizing: border-box;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-xsmall);
    background: none;
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-size-body);
    text-align: start;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sidebar :global(li > input) {
    border: 1px solid var(--color-focus);
    background: var(--color-background);
  }

  .sidebar :global(li > [role='treeitem']) {
    cursor: default;
    transition: background-color var(--motion-fast) ease-out;
  }

  .sidebar :global(li > [role='treeitem']:hover) {
    background: var(--color-surface-hover);
  }

  .sidebar :global(li > [role='treeitem'].selected) {
    background: var(--color-surface-selected);
    font-weight: 500;
  }

  .sidebar :global(li > [role='treeitem'].unavailable) {
    color: var(--color-text-secondary);
    font-style: italic;
  }

  .sidebar :global(li > [role='treeitem']:focus-visible) {
    outline: 2px solid var(--color-focus);
  }

  .sidebar :global(.empty-state) {
    margin: 0 var(--space-2);
    font-size: var(--text-size-small);
    color: var(--color-text-secondary);
  }

  @media (forced-colors: active) {
    .sidebar :global(li > [role='treeitem'].selected) {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }

    .sidebar :global(li > [role='treeitem'].selected *) {
      color: inherit;
    }

    .sidebar :global(li > [role='treeitem'].selected .severity-icon .mark) {
      stroke: Highlight;
    }

    .sidebar :global(li > [role='treeitem'].selected.drop-target) {
      outline-color: HighlightText;
    }

    .sidebar :global(li > [role='treeitem'].selected:focus-visible) {
      outline-color: CanvasText;
    }

    .section-divider {
      background: CanvasText;
    }
  }
</style>
