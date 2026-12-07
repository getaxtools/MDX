<script lang="ts">
  import { readableWebAddress } from '@mdx/core';
  import type { Translator } from '@mdx/i18n';
  import type { ViewerCommand } from '../viewer/viewerCommands';

  const OPEN_DELAY_MS = 500;

  interface Props {
    address: string;
    translator: Translator;
    onCommand: (command: ViewerCommand) => void;
  }

  const { address, translator, onCommand }: Props = $props();
  const question = $derived(translator.translate('webAddressConfirmation.question'));
  const shownAddress = $derived(readableWebAddress(address) ?? address);
  let isReadyToOpen = $state(false);
  let announcement = $state('');

  // Each new address must be on screen a moment before Open counts, so a click meant for something else cannot approve it.
  $effect(() => {
    const shown = `${question} ${shownAddress}`;
    isReadyToOpen = false;
    announcement = shown;
    const timer = globalThis.setTimeout(() => (isReadyToOpen = true), OPEN_DELAY_MS);
    return () => globalThis.clearTimeout(timer);
  });

  function open(): void {
    if (isReadyToOpen) onCommand({ kind: 'confirmWebAddress', address });
  }

  function ignoreHeldKey(event: KeyboardEvent): void {
    if (event.repeat) event.preventDefault();
  }
</script>

<div class="web-address-confirmation" role="region" aria-label={question}>
  <p class="visually-hidden" role="status">{announcement}</p>
  <span class="question">{question}</span>
  <bdi class="address" dir="ltr" data-testid="web-address-to-confirm">{shownAddress}</bdi>
  <button
    type="button"
    class="primary"
    aria-disabled={!isReadyToOpen}
    data-ready={isReadyToOpen}
    onclick={open}
    onkeydown={ignoreHeldKey}
  >
    {translator.translate('webAddressConfirmation.open')}
  </button>
  <button
    type="button"
    onclick={() => onCommand({ kind: 'declineWebAddress', address })}
    onkeydown={ignoreHeldKey}
  >
    {translator.translate('webAddressConfirmation.cancel')}
  </button>
</div>

<style>
  .web-address-confirmation {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-4);
    background: var(--color-notice-background);
    border-bottom: 1px solid var(--color-notice-border);
    font-size: var(--text-size-body);
  }

  .question {
    flex-shrink: 0;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* The whole address shows, wrapped, so no part of it can hide behind an ellipsis. */
  .address {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    overflow-wrap: anywhere;
    unicode-bidi: isolate;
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

  button.primary {
    background: var(--color-accent);
    border-color: var(--color-accent);
    color: var(--color-accent-text);
  }

  button.primary:hover:not(:disabled) {
    background: var(--color-accent-hover);
  }

  button.primary:active:not(:disabled) {
    background: var(--color-accent-pressed);
  }

  button.primary[aria-disabled='true'] {
    opacity: 0.6;
  }

  button:focus-visible {
    outline: 2px solid var(--color-focus);
  }
</style>
