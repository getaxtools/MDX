<script lang="ts">
  import type { Translator } from '@mdx/i18n';
  import Dialog from '../../components/Dialog.svelte';
  import type { ViewerCommand } from '../viewer/viewerCommands';
  import { checkWebAddress } from './webAddressEntry';

  interface Props {
    translator: Translator;
    onCommand: (command: ViewerCommand) => void;
    onClose: () => void;
  }

  const { translator, onCommand, onClose }: Props = $props();

  let addressText = $state('');
  let hasTriedToOpen = $state(false);
  let hasOpened = false;
  const entry = $derived(checkWebAddress(addressText));
  const isSchemeBeingTyped = $derived('https://'.startsWith(addressText.trim().toLowerCase()));
  const isProblemShown = $derived(!entry.isOpenable && (hasTriedToOpen || !isSchemeBeingTyped));
  const previewText = $derived.by(() => {
    if (!entry.isOpenable) return '';
    const { fetchedAddress: address, fallbackAddress } = entry;
    if (fallbackAddress === undefined) return translator.translate('openWebAddress.preview', { address });
    return translator.translate('openWebAddress.previewWithFallback', { address, fallbackAddress });
  });

  function open() {
    hasTriedToOpen = true;
    if (!entry.isOpenable) return;
    hasOpened = true;
    onCommand({ kind: 'openWebAddress', address: addressText.trim() });
  }
</script>

<Dialog
  title={translator.translate('openWebAddress.title')}
  closeLabel={translator.translate('dialog.close.label')}
  closeTooltip={translator.translate('dialog.close.tooltip')}
  cancelLabel={translator.translate('openWebAddress.cancel')}
  primary={{ label: translator.translate('openWebAddress.open'), onActivate: open }}
  shouldReturnFocus={() => !hasOpened}
  {onClose}
>
  <div class="fields">
    <label for="web-address">{translator.translate('openWebAddress.label')}</label>
    <input
      bind:value={addressText}
      id="web-address"
      type="url"
      spellcheck="false"
      autocomplete="off"
      aria-invalid={isProblemShown}
      aria-describedby="web-address-preview web-address-problem"
    />
    <p
      id="web-address-preview"
      class="preview"
      data-testid={entry.isOpenable ? 'web-address-preview' : undefined}
    >
      {previewText}
    </p>
    <p id="web-address-problem" class="problem" role="alert">
      {isProblemShown && !entry.isOpenable ? translator.translate(entry.problemKey) : ''}
    </p>
  </div>
</Dialog>

<style>
  .fields {
    display: grid;
    gap: var(--space-2);
    width: min(30rem, 80vw);
  }

  input {
    height: 32px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
    background: var(--color-background);
    color: var(--color-text);
    font: inherit;
  }

  input[aria-invalid='true'] {
    border-color: var(--color-alert-caution);
  }

  input:focus-visible {
    outline: 2px solid var(--color-focus);
  }

  .preview,
  .problem {
    min-height: 1.2em;
    margin: 0;
    font-size: var(--text-size-small);
    overflow-wrap: anywhere;
  }

  .preview {
    color: var(--color-text-secondary);
  }
</style>
