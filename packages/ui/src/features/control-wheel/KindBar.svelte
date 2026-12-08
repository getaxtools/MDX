<script lang="ts">
  import type { KindSwitcher, WorkspaceKindsState } from '@mdx/core';
  import type { Translator } from '@mdx/i18n';
  import LazyView from '../lazy-panels/LazyView.svelte';
  import type { ViewerCommand } from '../viewer/viewerCommands';
  import { viewerPanels } from '../viewer/viewerPanels';
  import KindIcon from './KindIcon.svelte';
  import { GEAR_ICON, KIND_ICONS, kindColourOf, kindNameOf } from './kindPresentation';

  interface Props {
    kinds: WorkspaceKindsState;
    kindSwitcher: KindSwitcher;
    translator: Translator;
    onCommand: (command: ViewerCommand) => void;
    onLoadFailed?: (() => void) | undefined;
  }

  const { kinds, kindSwitcher, translator, onCommand, onLoadFailed }: Props = $props();

  /** With one built kind there is nothing to switch to, so the bar stays out of the way. */
  const MIN_BUILT_KINDS = 2;

  let group: HTMLElement | undefined = $state();
  let gearButton: HTMLButtonElement | undefined = $state();
  let isKindSettingsOpen = $state(false);
  let isPopupAwaitingCode = false;

  const builtKindCount = $derived(kinds.kinds().filter((kind) => kind.availability === 'built').length);
  const isShown = $derived(kindSwitcher !== 'wheel' && builtKindCount >= MIN_BUILT_KINDS);
  const gearLabel = $derived(translator.translate('controlWheel.gear.label'));

  $effect(() => {
    if (!isKindSettingsOpen) return undefined;
    function closeOnPressOutside(event: PointerEvent) {
      if (event.target instanceof Node && !group?.contains(event.target)) isKindSettingsOpen = false;
    }
    globalThis.addEventListener('pointerdown', closeOnPressOutside, true);
    return () => globalThis.removeEventListener('pointerdown', closeOnPressOutside, true);
  });

  function toggleKindSettings() {
    isPopupAwaitingCode = viewerPanels.kindSettings.loaded === undefined;
    isKindSettingsOpen = !isKindSettingsOpen;
  }

  function mayPopupTakeFocus(): boolean {
    const focused = globalThis.document.activeElement;
    return !isPopupAwaitingCode || focused === gearButton || focused === globalThis.document.body;
  }

  function closeAfterFailedLoad() {
    isKindSettingsOpen = false;
    onLoadFailed?.();
  }

  function closeKindSettings() {
    isKindSettingsOpen = false;
    gearButton?.focus();
  }
</script>

{#if isShown}
  <div
    bind:this={group}
    class="kind-bar"
    role="group"
    aria-label={translator.translate('controlWheel.kinds.label')}
  >
    {#each kinds.enabledKindIds() as kindId (kindId)}
      {@const name = kindNameOf(kindId, translator)}
      <button
        class="kind"
        aria-label={name}
        title={name}
        aria-pressed={kindId === kinds.activeKindId()}
        style:--kind-colour={kindColourOf(kindId)}
        onclick={() => onCommand({ kind: 'switchWorkspaceKind', kindId })}
      >
        <KindIcon paths={KIND_ICONS[kindId]} />
      </button>
    {/each}
    <button
      bind:this={gearButton}
      aria-label={gearLabel}
      title={gearLabel}
      aria-haspopup="dialog"
      aria-expanded={isKindSettingsOpen}
      onclick={toggleKindSettings}
    >
      <KindIcon paths={GEAR_ICON} />
    </button>
    {#if isKindSettingsOpen}
      <LazyView module={viewerPanels.kindSettings} shouldHoldKeys onFailed={closeAfterFailedLoad}>
        {#snippet children(KindSettingsPopup)}
          <KindSettingsPopup
            {kinds}
            anchor="bar"
            {translator}
            {onCommand}
            onClose={closeKindSettings}
            shouldTakeFocus={mayPopupTakeFocus}
          />
        {/snippet}
      </LazyView>
    {/if}
  </div>
  <hr class="separator" />
{/if}

<style>
  .kind-bar {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    align-items: center;
  }

  /* The place that holds keys while the popup loads must not move the buttons. */
  .kind-bar > :global([aria-busy='true']) {
    position: absolute;
  }

  button {
    position: relative;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: var(--radius-medium);
    background: none;
    color: var(--color-text-secondary);
  }

  button:hover {
    color: var(--color-text);
    background: var(--color-surface-hover);
  }

  .kind {
    color: var(--kind-colour);
  }

  .kind:hover {
    color: var(--kind-colour);
  }

  button[aria-pressed='true'] {
    background: color-mix(in srgb, var(--kind-colour) 14%, transparent);
  }

  /* The pressed kind also gets a mark at its start edge, so it is not shown by colour alone. */
  button[aria-pressed='true']::before {
    content: '';
    position: absolute;
    inset-block: 6px;
    inset-inline-start: -6px;
    width: 3px;
    border-radius: 2px;
    background: var(--kind-colour);
  }

  button:focus-visible {
    outline: 2px solid var(--color-focus);
  }

  .separator {
    width: 24px;
    margin: var(--space-1) 0;
    border: 0;
    border-top: 1px solid var(--color-border);
  }

  @media (forced-colors: active) {
    button[aria-pressed='true'] {
      outline: 1px solid Highlight;
    }

    button[aria-pressed='true']::before {
      background: Highlight;
    }
  }
</style>
