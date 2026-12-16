<script lang="ts">
  import type { MessageKey, Translator } from '@mdx/i18n';
  import { untrack } from 'svelte';
  import type { ProtectedFolderWarning } from '@mdx/platform';
  import ContextMenu from '../../components/ContextMenu.svelte';
  import {
    contextMenuPosition,
    isContextMenuKey,
    type ContextMenuRequest,
  } from '../../components/ContextMenuItem';
  import ExplorerSectionHeader from '../explorer/ExplorerSectionHeader.svelte';
  import { shortcutLabelFor, tooltipWithShortcut } from '../shortcuts/commandShortcuts';
  import type { ViewerCommand } from '../viewer/viewerCommands';
  import type { ProtectedNotesView } from './ProtectedNotesActions';
  import ProtectedUnlockPanel from './ProtectedUnlockPanel.svelte';

  interface Props {
    view: ProtectedNotesView;
    translator: Translator;
    isExpanded: boolean;
    onToggleExpanded: () => void;
    activeDocumentKey?: string | undefined;
    onCommand: (command: ViewerCommand) => void;
  }

  const { view, translator, isExpanded, onToggleExpanded, activeDocumentKey, onCommand }: Props = $props();

  const FOLDER_WARNINGS: Record<ProtectedFolderWarning, MessageKey> = {
    olderNotes: 'protectedNotes.folderWarning.olderNotes',
    changedVault: 'protectedNotes.folderWarning.changedVault',
    checkUnavailable: 'protectedNotes.folderWarning.checkUnavailable',
  };

  const STATE_LABELS: Record<ProtectedNotesView['state'], MessageKey> = {
    notSetUp: 'protectedNotes.section.locked',
    locked: 'protectedNotes.section.locked',
    lockedUnknown: 'protectedNotes.section.statusUnknown',
    unlocked: 'protectedNotes.section.unlocked',
  };

  const lockLabel = $derived(translator.translate('protectedNotes.lock.command'));
  const lockTooltip = $derived(
    tooltipWithShortcut(lockLabel, shortcutLabelFor({ kind: 'lockProtectedNotes' }, translator)),
  );

  let isCreating = $state(false);
  let newTitle = $state('');
  let searchQuery = $state(untrack(() => view.search?.query ?? ''));
  const shownNotes = $derived(view.search?.foundNotes ?? view.notes);
  const isSearchShown = $derived(view.search !== undefined);

  $effect(() => {
    if (!isSearchShown) searchQuery = '';
  });

  type NoteListing = ProtectedNotesView['notes'][number];

  let menuRequest: (ContextMenuRequest & { readonly note: NoteListing }) | undefined = $state();
  let menuReturnFocus: HTMLElement | undefined;

  // A menu whose note left the list, as on a lock, must not come back when it is listed again.
  $effect(() => {
    if (menuRequest && !view.notes.some((note) => note.noteId === menuRequest?.note.noteId))
      menuRequest = undefined;
  });

  function openMenu(event: MouseEvent | KeyboardEvent, note: NoteListing) {
    event.preventDefault();
    menuReturnFocus = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
    menuRequest = { note, ...contextMenuPosition(event) };
  }

  function closeMenu() {
    menuRequest = undefined;
    menuReturnFocus?.focus();
  }

  function moveOutFromMenu() {
    if (menuRequest) onCommand({ kind: 'showProtectedMoveOut', noteId: menuRequest.note.noteId });
  }

  function startCreating() {
    if (!isExpanded) onToggleExpanded();
    newTitle = '';
    isCreating = true;
  }

  /** Enter creates the note and Escape gives up, as when naming a note in the note tree. */
  function handleTitleKeydown(event: KeyboardEvent) {
    if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    isCreating = false;
    if (event.key === 'Enter' && newTitle.trim() !== '') {
      onCommand({ kind: 'createProtectedNote', title: newTitle });
    }
  }

  function focusOnShow(element: HTMLElement) {
    element.focus();
  }
</script>

<section class="protected-notes" aria-labelledby="protected-notes-heading">
  <ExplorerSectionHeader
    section="protectedNotes"
    headingId="protected-notes-heading"
    title={translator.translate('protectedNotes.section.title')}
    {isExpanded}
    onToggle={onToggleExpanded}
  >
    {#snippet status()}
      {#if view.state !== 'notSetUp'}
        <span class="status" class:unlocked={view.state === 'unlocked'}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="3.5" y="7" width="9" height="6.5" rx="1" />
            <path
              d={view.state === 'unlocked' ? 'M5.5 7V5a2.5 2.5 0 0 1 5-.6' : 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2'}
            />
          </svg>
          {translator.translate(STATE_LABELS[view.state])}
        </span>
      {/if}
    {/snippet}
    {#snippet actions()}
      {#if view.state === 'unlocked'}
        <button
          class="header-action"
          aria-label={lockLabel}
          title={lockTooltip}
          onclick={() => onCommand({ kind: 'lockProtectedNotes' })}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="3.5" y="7" width="9" height="6.5" rx="1" />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
          </svg>
        </button>
      {/if}
      {#if view.state === 'unlocked' && view.folderWarning === undefined}
        <button
          class="header-action"
          aria-label={translator.translate('protectedNotes.section.newNote')}
          title={translator.translate('protectedNotes.section.newNote')}
          onclick={startCreating}
        >
          <span aria-hidden="true">+</span>
        </button>
      {/if}
    {/snippet}
  </ExplorerSectionHeader>
  {#if isExpanded}
    <div class="body">
      {#if view.state === 'notSetUp'}
        <p class="explanation">{translator.translate('protectedNotes.section.notSetUp')}</p>
        <button class="action" onclick={() => onCommand({ kind: 'showProtectedSetUp' })}>
          {translator.translate('protectedNotes.section.protectNotes')}
        </button>
        <button
          class="link"
          disabled={view.isBusy}
          onclick={() => onCommand({ kind: 'restoreProtectedBackup' })}
        >
          {translator.translate('protectedNotes.restore.command')}
        </button>
      {:else if view.state === 'lockedUnknown'}
        <p class="explanation" role="alert">
          {translator.translate('protectedNotes.section.lockedUnknown')}
        </p>
        <button
          class="action"
          disabled={view.isBusy}
          onclick={() => onCommand({ kind: 'retryProtectedRead' })}
        >
          {translator.translate('protectedNotes.section.tryAgain')}
        </button>
        <button
          class="action"
          disabled={view.isBusy}
          onclick={() => onCommand({ kind: 'lockAllProtectedNotes' })}
        >
          {translator.translate('protectedNotes.section.lockAll')}
        </button>
      {:else if view.state === 'locked'}
        {#if view.isRecoveryKeyCovered}
          <p class="explanation">{translator.translate('protectedNotes.setUp.recoveryKeyCovered')}</p>
        {/if}
        <ProtectedUnlockPanel {view} {translator} {onCommand} />
        <button
          class="link"
          disabled={view.isBusy}
          onclick={() => onCommand({ kind: 'backUpProtectedNotes' })}
        >
          {translator.translate('protectedNotes.backup.command')}
        </button>
      {:else if view.folderWarning}
        <div class="folder-warning" role="alert">
          <p>{translator.translate(FOLDER_WARNINGS[view.folderWarning])}</p>
          <button class="action" onclick={() => onCommand({ kind: 'acceptProtectedFolder' })}>
            {translator.translate('protectedNotes.folderWarning.keep')}
          </button>
          <button class="action" onclick={() => onCommand({ kind: 'lockProtectedNotes' })}>
            {translator.translate('protectedNotes.lock.button')}
          </button>
        </div>
      {:else}
        {#if isCreating}
          <input
            use:focusOnShow
            bind:value={newTitle}
            aria-label={translator.translate('protectedNotes.section.newNoteTitle')}
            autocomplete="off"
            spellcheck="false"
            onkeydown={handleTitleKeydown}
            onblur={() => (isCreating = false)}
          />
        {/if}
        {#if view.notes.length > 0 || view.search}
          <input
            type="search"
            bind:value={searchQuery}
            aria-label={translator.translate('protectedNotes.search.label')}
            autocomplete="off"
            spellcheck="false"
            oninput={() => onCommand({ kind: 'searchProtectedNotes', query: searchQuery })}
          />
        {/if}
        {#if view.search && !view.search.foundNotes}
          <p class="explanation" role="status">{translator.translate('protectedNotes.search.searching')}</p>
        {:else if view.search?.foundNotes?.length === 0}
          <p class="explanation" role="status">{translator.translate('protectedNotes.search.noMatch')}</p>
        {:else if view.notes.length === 0}
          <p class="explanation">{translator.translate('protectedNotes.section.empty')}</p>
        {:else}
          <ul aria-labelledby="protected-notes-heading">
            {#each shownNotes as note (note.noteId)}
              <li>
                <button
                  class="note"
                  aria-current={note.canonicalKey === activeDocumentKey ? 'page' : undefined}
                  onclick={() => onCommand({ kind: 'openProtectedNote', noteId: note.noteId })}
                  oncontextmenu={(event) => openMenu(event, note)}
                  onkeydown={(event) => {
                    if (isContextMenuKey(event)) openMenu(event, note);
                  }}
                >
                  {note.title}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if view.canUnlockOnThisPc}
          <button class="link" onclick={() => onCommand({ kind: 'forgetProtectedOnThisPc' })}>
            {translator.translate('protectedNotes.unlock.forgetThisPc')}
          </button>
        {/if}
        <button
          class="link"
          disabled={view.isBusy}
          onclick={() => onCommand({ kind: 'backUpProtectedNotes' })}
        >
          {translator.translate('protectedNotes.backup.command')}
        </button>
      {/if}
    </div>
  {/if}
</section>
{#if menuRequest}
  <ContextMenu
    label={translator.translate('protectedNotes.section.menuLabel', { name: menuRequest.note.title })}
    items={[{ id: 'moveOut', label: translator.translate('protectedNotes.moveOut.menuItem') }]}
    position={menuRequest}
    onChoose={moveOutFromMenu}
    onClose={closeMenu}
  />
{/if}

<style>
  .body {
    display: grid;
    gap: var(--space-2);
    padding: 0 var(--space-1) var(--space-2);
  }

  .status {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 2px;
    margin-inline-start: auto;
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
    font-weight: 400;
    text-transform: none;
  }

  .status.unlocked {
    color: var(--color-text);
  }

  .status svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.3;
    stroke-linecap: round;
  }

  .explanation {
    margin: 0;
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
  }

  .action {
    justify-self: start;
    min-height: 28px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit;
  }

  .action:hover {
    background: var(--color-surface-hover);
  }

  .action:focus-visible {
    outline: 2px solid var(--color-focus);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .note {
    display: block;
    width: 100%;
    min-height: 24px;
    padding: 2px var(--space-2);
    overflow: hidden;
    border: 0;
    border-radius: var(--radius-xsmall);
    background: none;
    color: inherit;
    font: inherit;
    text-align: start;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .note:hover {
    background: var(--color-surface-hover);
  }

  .note[aria-current='page'] {
    background: var(--color-surface-selected, var(--color-surface-hover));
    font-weight: 600;
  }

  .note:focus-visible,
  .link:focus-visible,
  .header-action:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--color-focus);
  }

  .folder-warning {
    display: grid;
    gap: var(--space-2);
    padding: var(--space-2);
    border-inline-start: 3px solid var(--color-alert-warning);
    background: var(--color-surface-raised);
  }

  .folder-warning p {
    margin: 0;
  }

  input {
    width: 100%;
    height: 26px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
    background: var(--color-background);
    color: var(--color-text);
    font: inherit;
  }

  .link {
    justify-self: start;
    min-height: 24px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-accent);
    font: inherit;
    font-size: var(--text-size-small);
    text-decoration: underline;
  }

  .header-action {
    min-width: 24px;
    min-height: 24px;
    margin-inline-end: var(--space-1);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-xsmall);
    background: none;
    color: var(--color-text-secondary);
    font: inherit;
    font-size: 1.1em;
  }

  .header-action svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.3;
    stroke-linecap: round;
    vertical-align: -2px;
  }

  .header-action:hover {
    background: var(--color-surface-hover);
    color: var(--color-text);
  }

  @media (forced-colors: active) {
    .note[aria-current='page'] {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }

    .note[aria-current='page']:focus-visible {
      outline-color: CanvasText;
    }
  }
</style>
