<script lang="ts">
  import type { Translator } from '@mdx/i18n';
  import type { ViewerCommand } from '../viewer/viewerCommands';

  interface Props {
    address: string;
    translator: Translator;
    onCommand: (command: ViewerCommand) => void;
  }

  const { address, translator, onCommand }: Props = $props();
  const status = $derived(translator.translate('webAddressOpening.status', { address }));
</script>

<div class="web-address-progress">
  <progress aria-label={status}></progress>
  <span class="status" role="status">{status}</span>
  <button type="button" onclick={() => onCommand({ kind: 'cancelWebAddressOpen' })}>
    {translator.translate('webAddressOpening.cancel')}
  </button>
</div>

<style>
  .web-address-progress {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-4);
    background: var(--color-notice-background);
    border-bottom: 1px solid var(--color-notice-border);
    font-size: var(--text-size-body);
  }

  progress {
    flex-shrink: 0;
    width: 6rem;
    accent-color: var(--color-accent);
  }

  .status {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  button {
    flex-shrink: 0;
    border: 1px solid var(--color-notice-border);
    border-radius: var(--radius-medium);
    background: none;
    color: var(--color-text);
    font: inherit;
    padding: var(--space-1) var(--space-3);
  }

  button:focus-visible {
    outline: 2px solid var(--color-focus);
  }
</style>
