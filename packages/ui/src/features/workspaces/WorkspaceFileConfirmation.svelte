<script lang="ts">
  import type { WorkspaceKindId } from '@mdx/core';
  import type { Translator } from '@mdx/i18n';
  import { isRemoteLocation } from '@mdx/platform';
  import Dialog from '../../components/Dialog.svelte';
  import { kindNameOf } from '../control-wheel/kindPresentation';
  import type { PendingWorkspaceFile } from './WorkspaceFileActions';

  interface Props {
    pending: PendingWorkspaceFile;
    translator: Translator;
    onOpen: () => void;
    onCancel: () => void;
  }

  const { pending, translator, onOpen, onCancel }: Props = $props();

  const kind = $derived(kindNameOf(pending.workspace.kindId as WorkspaceKindId, translator));
  const favouriteLocations = $derived(pending.workspace.favourites.map((favourite) => favourite.location));
  /** Everything confirming makes readable: the folders, then the favourite files and folders. */
  const readablePaths = $derived([
    ...new Set(
      [
        ...pending.workspace.roots,
        ...favouriteLocations.filter((location) => !isRemoteLocation(location)),
      ].map((location) => location.displayPath),
    ),
  ]);
  // The key, not the written address: it is what a request would use, with look-alike letters in it encoded.
  const webAddresses = $derived([
    ...new Set(
      favouriteLocations
        .filter((location) => isRemoteLocation(location))
        .map((location) => location.canonicalKey),
    ),
  ]);
  const openLabel = $derived(
    pending.isKindDisabled
      ? translator.translate('workspaces.fileDialog.enableAndOpen', { kind })
      : translator.translate('workspaces.fileDialog.open'),
  );
</script>

<Dialog
  title={translator.translate('workspaces.fileDialog.title', { name: pending.workspace.name })}
  closeLabel={translator.translate('dialog.close.label')}
  closeTooltip={translator.translate('dialog.close.tooltip')}
  cancelLabel={translator.translate('workspaces.fileDialog.cancel')}
  primary={{ label: openLabel, onActivate: onOpen }}
  shouldStartOnCancel
  onClose={onCancel}
>
  <p>{translator.translate('workspaces.fileDialog.kind', { kind })}</p>
  {#if readablePaths.length === 0}
    <p>{translator.translate('workspaces.fileDialog.nothingReadable')}</p>
  {:else}
    <p id="workspace-file-readable">{translator.translate('workspaces.fileDialog.readable')}</p>
    <ul aria-labelledby="workspace-file-readable">
      {#each readablePaths as path (path)}
        <li>{path}</li>
      {/each}
    </ul>
  {/if}
  {#if webAddresses.length > 0}
    <p id="workspace-file-web">{translator.translate('workspaces.fileDialog.webAddresses')}</p>
    <ul aria-labelledby="workspace-file-web">
      {#each webAddresses as address (address)}
        <li>{address}</li>
      {/each}
    </ul>
  {/if}
</Dialog>

<style>
  p {
    margin: 0 0 var(--space-2);
  }

  ul {
    max-height: 12rem;
    margin: 0 0 var(--space-3);
    padding-inline-start: var(--space-4);
    overflow-y: auto;
    font-family: var(--font-mono);
    font-size: var(--text-size-small);
    overflow-wrap: anywhere;
  }
</style>
