<script lang="ts">
  import { webAddressParts } from '@mdx/core';
  import type { Translator } from '@mdx/i18n';
  import TreeItemIcon from '../folder-tree/TreeItemIcon.svelte';

  interface Props {
    /** The document's web key, which carries none of the hidden characters an address may be typed with. */
    address: string;
    fetchedAtMs: number | undefined;
    translator: Translator;
    onCopyAddress: () => void;
  }

  const { address, fetchedAtMs, translator, onCopyAddress }: Props = $props();

  const host = $derived(webAddressParts(address)?.host ?? '');
</script>

<span class="web-source">
  <TreeItemIcon kind="web" />
  {translator.translate('statusBar.webDocument.host', { host })}
</span>
<span>{translator.translate('statusBar.webDocument.readOnly')}</span>
{#if fetchedAtMs !== undefined}
  <span>{translator.translate('statusBar.webDocument.fetchedAt', { fetchedAt: new Date(fetchedAtMs) })}</span>
{/if}
<button onclick={onCopyAddress}>{translator.translate('webDocument.copyAddress')}</button>

<style>
  .web-source {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
  }

  button {
    min-height: 1.5rem;
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-xsmall);
    background: none;
    color: inherit;
    font: inherit;
  }

  button:hover {
    background: var(--color-surface-hover);
    color: var(--color-text);
  }

  button:focus-visible {
    outline: 2px solid var(--color-focus);
  }
</style>
