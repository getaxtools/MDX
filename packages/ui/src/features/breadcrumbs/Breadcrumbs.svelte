<script lang="ts">
  import type { Translator } from '@mdx/i18n';
  import type { OutlineEntry } from '@mdx/renderer';
  import ContextMenu from '../../components/ContextMenu.svelte';
  import { contextMenuPosition, type ContextMenuRequest } from '../../components/ContextMenuItem';
  import { breadcrumbFolders, webAddressFolders } from './breadcrumbFolders';

  interface Props {
    displayPath: string;
    fileName: string;
    /** False for a new document, which has no folder yet. */
    hasFolder: boolean;
    /** A web document's address: its host and path show as plain text, as there is no folder to reveal. */
    webAddress?: string | undefined;
    outline: readonly OutlineEntry[];
    currentHeadingId?: string | undefined;
    translator: Translator;
    onRevealInExplorer: () => void;
    onSelectHeading: (entry: OutlineEntry) => void;
  }

  const {
    displayPath,
    fileName,
    hasFolder,
    webAddress,
    outline,
    currentHeadingId,
    translator,
    onRevealInExplorer,
    onSelectHeading,
  }: Props = $props();

  let headingsMenu: ContextMenuRequest | undefined = $state();

  const folders = $derived(hasFolder ? breadcrumbFolders(displayPath) : { names: [], isShortened: false });
  const webFolders = $derived(webAddress === undefined ? undefined : webAddressFolders(webAddress));
  const currentHeading = $derived(outline.find((entry) => entry.id === currentHeadingId));
  const headingItems = $derived(
    outline.map((entry) => ({ id: entry.id, label: `${'  '.repeat(entry.level - 1)}${entry.text}` })),
  );

  function openHeadings(event: MouseEvent) {
    headingsMenu = contextMenuPosition(event);
  }

  function chooseHeading(headingId: string) {
    const entry = outline.find((candidate) => candidate.id === headingId);
    if (entry) onSelectHeading(entry);
  }
</script>

<nav class="breadcrumbs" aria-label={translator.translate('breadcrumbs.label')}>
  <ol>
    {#if folders.isShortened}
      <li aria-hidden="true">…</li>
    {/if}
    {#each folders.names as folder, index (index)}
      <li>
        <button title={translator.translate('breadcrumbs.revealInExplorer')} onclick={onRevealInExplorer}>
          {folder}
        </button>
      </li>
    {/each}
    {#if webFolders}
      <li><span class="web-folder" dir="ltr">{webFolders.host}</span></li>
      {#if webFolders.isShortened}
        <li aria-hidden="true">…</li>
      {/if}
      {#each webFolders.names as folder, index (index)}
        <li><span class="web-folder" dir="ltr">{folder}</span></li>
      {/each}
    {/if}
    <li>
      <span class="file" aria-current="page" dir={webAddress === undefined ? undefined : 'ltr'}
        >{fileName}</span
      >
    </li>
    {#if outline.length > 0}
      <li>
        <button
          aria-haspopup="menu"
          title={translator.translate('breadcrumbs.headings')}
          onclick={openHeadings}
        >
          {currentHeading?.text ?? translator.translate('breadcrumbs.headings')}
        </button>
      </li>
    {/if}
  </ol>
</nav>
{#if headingsMenu}
  <ContextMenu
    label={translator.translate('breadcrumbs.headings')}
    items={headingItems}
    position={headingsMenu}
    onChoose={chooseHeading}
    onClose={() => (headingsMenu = undefined)}
  />
{/if}

<style>
  .breadcrumbs {
    flex: 1 1 auto;
    min-width: 0;
    font-size: var(--text-size-body);
    color: var(--color-text-secondary);
  }

  ol {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
  }

  li + li::before {
    content: '›';
    padding: 0 2px;
    color: var(--color-text-tertiary);
  }

  :global([dir='rtl']) li + li::before {
    content: '‹';
  }

  button,
  .file,
  .web-folder {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 2px var(--space-1);
    border: 0;
    border-radius: var(--radius-xsmall);
    background: none;
    color: inherit;
    font: inherit;
  }

  .web-folder,
  .file[dir='ltr'] {
    unicode-bidi: isolate;
  }

  .file {
    color: var(--color-text);
    font-weight: 500;
  }

  button:hover {
    color: var(--color-text);
    background: var(--color-surface-hover);
  }

  button:focus-visible {
    outline: 2px solid var(--color-focus);
  }
</style>
