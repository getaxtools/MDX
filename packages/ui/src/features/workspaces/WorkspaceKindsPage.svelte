<script lang="ts">
  import {
    flipKindSwitch,
    kindsPageEntriesOf,
    type KindsPageEntry,
    type KindToggleOutcome,
    type KindsPageStatus,
    type WorkspaceKindId,
    type WorkspaceKindsState,
  } from '@mdx/core';
  import type { MessageKey, Translator } from '@mdx/i18n';
  import { onMount, tick } from 'svelte';
  import KindIcon from '../control-wheel/KindIcon.svelte';
  import {
    CHECK_ICON,
    GEAR_ICON,
    kindColourOf,
    kindDescriptionOf,
    kindNameOf,
    kindTextColourOf,
  } from '../control-wheel/kindPresentation';
  import {
    applyWorkspaceKindCommand,
    kindShownNoticeOf,
    type WorkspaceKindCommand,
  } from '../control-wheel/workspaceKindCommands';
  import type { ViewerCommand } from '../viewer/viewerCommands';
  import KindPreview from './KindPreview.svelte';

  interface Props {
    kinds: WorkspaceKindsState;
    /** The current shortcut of the control wheel, if it has one. */
    controlWheelShortcut: string | undefined;
    /** What leaving the page shows again, named on its back button. */
    returnsTo: 'document' | 'welcome';
    translator: Translator;
    onCommand: (command: ViewerCommand) => void;
    onClose: () => void;
  }

  const { kinds, controlWheelShortcut, returnsTo, translator, onCommand, onClose }: Props = $props();

  const STATUS_KEYS: Readonly<Record<KindsPageStatus, MessageKey>> = {
    active: 'workspaceKinds.page.status.active',
    on: 'workspaceKinds.page.status.on',
    off: 'workspaceKinds.page.status.off',
    later: 'workspaceKinds.availability.later',
  };

  const BACK_KEYS: Readonly<Record<Props['returnsTo'], MessageKey>> = {
    document: 'workspaceKinds.page.backToDocument',
    welcome: 'workspaceKinds.page.backToWelcome',
  };

  const entries = $derived(kindsPageEntriesOf(kinds));
  let announcement = $state('');
  let chosenKindId: WorkspaceKindId | undefined = $state();
  let pageElement: HTMLElement | undefined = $state();

  onMount(() => pageElement?.focus());

  $effect(() => {
    if (chosenKindId === undefined || kinds.activeKindId() !== chosenKindId) return;
    const notice = kindShownNoticeOf(chosenKindId, translator);
    chosenKindId = undefined;
    void announce(translator.translate(notice.key, notice.values));
  });

  function nameOf(kindId: WorkspaceKindId): string {
    return kindNameOf(kindId, translator);
  }

  async function announce(text: string | undefined) {
    if (text === undefined) return;
    announcement = '';
    await tick();
    announcement = text;
  }

  function noticeTextOf(command: WorkspaceKindCommand): string | undefined {
    const { notice } = applyWorkspaceKindCommand(kinds, command, translator);
    return notice && translator.translate(notice.key, notice.values);
  }

  function choose(kindId: WorkspaceKindId) {
    const command: WorkspaceKindCommand = { kind: 'switchWorkspaceKind', kindId };
    chosenKindId = noticeTextOf(command) === undefined ? undefined : kindId;
    onCommand(command);
  }

  function open(kindId: WorkspaceKindId) {
    onClose();
    onCommand({ kind: 'switchWorkspaceKind', kindId });
  }

  function flipSwitch(entry: KindsPageEntry) {
    const { outcome } = flipKindSwitch(kinds, entry.kindId);
    const command: WorkspaceKindCommand = {
      kind: 'setWorkspaceKindEnabled',
      kindId: entry.kindId,
      isEnabled: outcome === 'enabled',
    };
    void announce(switchAnnouncementOf(outcome, entry.kindId, command));
    if (outcome === 'enabled' || outcome === 'disabled' || outcome === 'disabledActive') onCommand(command);
  }

  function switchAnnouncementOf(
    outcome: KindToggleOutcome,
    kindId: WorkspaceKindId,
    command: WorkspaceKindCommand,
  ): string | undefined {
    const kind = nameOf(kindId);
    if (outcome === 'enabled') return translator.translate('workspaceKinds.page.turnedOn', { kind });
    if (outcome === 'disabled') return translator.translate('workspaceKinds.page.turnedOff', { kind });
    return noticeTextOf(command);
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    onClose();
  }
</script>

<!-- Esc leaves the page from any control on it, so the landmark listens for the key. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main
  bind:this={pageElement}
  class="kinds-page"
  tabindex="-1"
  aria-labelledby="kinds-page-heading"
  onkeydown={handleKeydown}
>
  <div class="layout">
    <div class="heading">
      <button class="back" onclick={onClose}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        {translator.translate(BACK_KEYS[returnsTo])}
      </button>
      <h1 id="kinds-page-heading">{translator.translate('workspaceKinds.page.title')}</h1>
      <p class="introduction">{translator.translate('workspaceKinds.page.introduction')}</p>
    </div>
    <ul class="cards" aria-label={translator.translate('workspaceKinds.page.kinds')}>
      {#each entries as entry (entry.kindId)}
        {@const kind = nameOf(entry.kindId)}
        {@const nameId = `kind-card-${entry.kindId}-name`}
        {@const descriptionId = `kind-card-${entry.kindId}-description`}
        {@const reasonId = `kind-card-${entry.kindId}-reason`}
        {@const isLocked = entry.switchState === 'lockedOn'}
        <li
          class="card"
          class:active={entry.status === 'active'}
          class:planned={entry.status === 'later'}
          aria-labelledby={nameId}
          style:--kind-colour={kindColourOf(entry.kindId)}
          style:--kind-text-colour={kindTextColourOf(entry.kindId)}
        >
          <button
            class="choose"
            aria-pressed={entry.status === 'active'}
            aria-describedby={descriptionId}
            disabled={!entry.canBeChosen}
            onclick={() => choose(entry.kindId)}
          >
            <span class="preview"><KindPreview kindId={entry.kindId} /></span>
            <span id={nameId} class="name">{kind}</span>
          </button>
          <p id={descriptionId} class="description">{kindDescriptionOf(entry.kindId, translator)}</p>
          <div class="footer">
            <span class="status">
              {#if entry.status === 'active'}<span class="status-check"><KindIcon paths={CHECK_ICON} /></span
                >{/if}
              {translator.translate(STATUS_KEYS[entry.status])}
            </span>
            {#if entry.status !== 'later' || entry.switchState !== 'none'}
              <span class="controls">
                {#if entry.status !== 'later'}
                  <button class="open" disabled={!entry.canBeChosen} onclick={() => open(entry.kindId)}>
                    {translator.translate('workspaceKinds.page.open', { kind })}
                  </button>
                {/if}
                {#if entry.switchState !== 'none'}
                  <span class="switch-area">
                    <button
                      class="switch"
                      role="switch"
                      aria-checked={entry.switchState !== 'off'}
                      aria-disabled={isLocked}
                      aria-describedby={isLocked ? reasonId : undefined}
                      onclick={() => flipSwitch(entry)}
                    >
                      <span class="visually-hidden"
                        >{translator.translate('workspaceKinds.page.switch', { kind })}</span
                      >
                      <span class="track" aria-hidden="true"></span>
                    </button>
                    {#if isLocked}
                      <span id={reasonId} class="reason" role="tooltip">
                        {translator.translate('workspaceKinds.notice.lastEnabled')}
                      </span>
                    {/if}
                  </span>
                {/if}
              </span>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
    <div class="actions">
      <button class="action" onclick={() => onCommand({ kind: 'toggleControlWheel' })}>
        {translator.translate('workspaceKinds.page.showControlWheel')}
        {#if controlWheelShortcut}<kbd>{controlWheelShortcut}</kbd>{/if}
      </button>
      <button
        class="action settings"
        aria-label={translator.translate('settings.title')}
        title={translator.translate('settings.title')}
        onclick={() => onCommand({ kind: 'showSettings' })}
      >
        <KindIcon paths={GEAR_ICON} />
      </button>
    </div>
    <p class="tip">
      {controlWheelShortcut
        ? translator.translate('workspaceKinds.page.mouseButtonTip', { shortcut: controlWheelShortcut })
        : translator.translate('workspaceKinds.page.mouseButtonTipWithoutShortcut')}
    </p>
  </div>
  <p class="visually-hidden" role="status">{announcement}</p>
</main>

<style>
  .kinds-page {
    container: kinds-page / inline-size;
    box-sizing: border-box;
    height: 100%;
    overflow: hidden auto;
    background: var(--color-surface);
    color: var(--color-text);
  }

  .layout {
    --kind-stage-height: 230px;

    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    padding: var(--space-10) var(--space-12) var(--space-12);
  }

  .heading {
    display: grid;
    gap: var(--space-3);
  }

  .back {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
    justify-self: start;
    min-block-size: 32px;
    padding: 0 var(--space-3) 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-medium);
    background: none;
    color: var(--color-text-secondary);
    font: inherit;
    font-size: var(--text-size-small);
  }

  .back:hover {
    background: var(--color-surface-hover);
    color: var(--color-text);
  }

  .back svg {
    inline-size: 16px;
    block-size: 16px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  h1 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 2.75rem;
    font-weight: 600;
    line-height: 1.05;
    letter-spacing: -0.02em;
  }

  .introduction {
    margin: 0;
    font-size: var(--text-size-reading);
    line-height: 1.5;
  }

  .introduction,
  .description,
  .tip {
    color: var(--color-text-secondary);
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: var(--space-8);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .card {
    display: flex;
    flex-direction: column;
    border: 1px solid transparent;
    border-radius: var(--radius-xxlarge);
    background: var(--color-surface-raised);
    box-shadow: 0 0 0 1px var(--color-border);
  }

  .card.active {
    box-shadow:
      0 0 0 2px var(--kind-colour),
      var(--shadow-medium);
  }

  .choose {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
    padding: var(--space-3) var(--space-3) var(--space-1);
    border: 0;
    border-radius: var(--radius-xlarge);
    background: none;
    color: inherit;
    font: inherit;
    text-align: start;
  }

  .preview {
    display: block;
    inline-size: 100%;
  }

  .card.planned .preview {
    opacity: 0.6;
    filter: grayscale(1);
  }

  .name {
    padding-inline: var(--space-3);
    font-family: var(--font-display);
    font-size: 1.375rem;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .card.planned .name {
    color: var(--color-text-secondary);
  }

  .description {
    margin: 0;
    padding: var(--space-2) var(--space-6) 0;
    font-size: var(--text-size-body);
    line-height: 1.5;
  }

  .footer {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    align-items: center;
    margin-block-start: auto;
    padding: var(--space-3) var(--space-6) var(--space-5);
  }

  .status {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
    box-sizing: border-box;
    min-block-size: 30px;
    padding: 0 var(--space-3);
    border: 1px solid transparent;
    border-radius: var(--radius-full);
    background: color-mix(in srgb, var(--color-text) 6%, var(--color-surface-raised));
    color: var(--color-text);
    font-size: var(--text-size-small);
    font-weight: 500;
  }

  .card.active .status {
    background: color-mix(in srgb, var(--kind-colour) 16%, var(--color-surface-raised));
    color: var(--color-text);
    font-weight: 600;
  }

  .card.planned .status {
    border: 1px dashed var(--color-text-secondary);
    background: none;
    color: var(--color-text-secondary);
  }

  .status-check {
    display: inline-flex;
    color: var(--kind-colour);
  }

  .status-check :global(svg) {
    width: 14px;
    height: 14px;
    stroke-width: 2.4;
  }

  .controls {
    display: flex;
    gap: var(--space-3);
    align-items: center;
    margin-inline-start: auto;
  }

  .open {
    min-block-size: 2rem;
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-xsmall);
    background: none;
    color: var(--kind-text-colour);
    font: inherit;
    font-size: var(--text-size-small);
    font-weight: 600;
  }

  .switch-area {
    position: relative;
  }

  .switch {
    display: flex;
    align-items: center;
    padding: 0;
    border: 0;
    border-radius: var(--radius-full);
    background: none;
  }

  .switch[aria-disabled='true'] {
    cursor: not-allowed;
  }

  .switch[aria-disabled='true'] .track {
    opacity: 0.5;
  }

  .track {
    position: relative;
    display: block;
    box-sizing: border-box;
    width: 48px;
    height: 28px;
    border: 1px solid var(--color-text-secondary);
    border-radius: var(--radius-full);
  }

  .track::after {
    content: '';
    position: absolute;
    inset-block-start: 6px;
    inset-inline-start: 6px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--color-text-secondary);
  }

  .switch[aria-checked='true'] .track {
    border-color: var(--kind-colour);
    background: var(--kind-colour);
  }

  .switch[aria-checked='true'] .track::after {
    inset-block-start: 2px;
    inset-inline-start: 22px;
    width: 22px;
    height: 22px;
    background: var(--color-accent-text);
  }

  .reason {
    position: absolute;
    inset-block-end: calc(100% + var(--space-1));
    inset-inline-end: 0;
    z-index: 1;
    inline-size: max-content;
    max-inline-size: 14rem;
    display: none;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-medium);
    background: var(--color-text);
    box-shadow: var(--shadow-small);
    color: var(--color-surface-raised);
    font-size: var(--text-size-small);
  }

  .switch-area:hover .reason,
  .switch:focus-visible + .reason {
    display: block;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    align-items: center;
  }

  .action {
    display: inline-flex;
    gap: var(--space-3);
    align-items: center;
    box-sizing: border-box;
    min-block-size: 44px;
    padding: 0 var(--space-2) 0 var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-full);
    background: var(--color-surface-raised);
    color: inherit;
    font: inherit;
    font-weight: 500;
  }

  .action.settings {
    justify-content: center;
    inline-size: 44px;
    padding: 0;
  }

  kbd {
    padding: 3px 7px;
    border-radius: var(--radius-xsmall);
    background: color-mix(in srgb, var(--color-text) 6%, var(--color-surface-raised));
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-size-small);
  }

  .tip {
    margin: 0;
    font-size: var(--text-size-small);
  }

  button:disabled {
    color: var(--color-text-secondary);
  }

  button:focus-visible {
    outline: 2px solid var(--color-focus);
  }

  .choose:focus-visible,
  .switch:focus-visible {
    outline-width: 3px;
    outline-offset: 3px;
  }

  .kinds-page:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: -2px;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  @container kinds-page (width < 1100px) {
    .layout {
      --kind-stage-height: 190px;

      gap: var(--space-10);
      padding: var(--space-8);
    }

    .cards {
      gap: var(--space-6);
    }
  }

  @container kinds-page (width < 800px) {
    .layout {
      gap: var(--space-8);
      padding: var(--space-6);
    }

    .cards {
      gap: var(--space-4);
    }

    h1 {
      font-size: 2rem;
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    .card {
      transition:
        transform var(--motion-fast) ease-out,
        box-shadow var(--motion-fast) ease-out;
    }

    .card:not(.planned):hover {
      transform: translateY(-2px);
    }

    .card:not(.planned, .active):hover {
      box-shadow:
        0 0 0 1px var(--color-border),
        var(--shadow-small);
    }

    .track::after {
      transition:
        inset-block-start var(--motion-fast) ease-out,
        inset-inline-start var(--motion-fast) ease-out,
        width var(--motion-fast) ease-out,
        height var(--motion-fast) ease-out;
    }
  }

  @media (forced-colors: active) {
    .card,
    .status {
      border: 1px solid CanvasText;
    }

    .card.active {
      border-width: 3px;
    }

    .card.planned,
    .card.planned .status {
      border-style: dashed;
    }

    .open,
    .back {
      text-decoration: underline;
    }

    .track {
      border-color: ButtonText;
    }

    .track::after {
      background: ButtonText;
    }

    .switch[aria-checked='true'] .track {
      border-color: Highlight;
      background: Highlight;
    }

    .switch[aria-checked='true'] .track::after {
      background: HighlightText;
    }

    .switch[aria-disabled='true'] .track {
      border-color: GrayText;
      background: GrayText;
      opacity: 1;
    }

    .reason {
      border: 1px solid CanvasText;
      background: Canvas;
      color: CanvasText;
    }

    button:disabled,
    .switch[aria-disabled='true'] {
      color: GrayText;
    }
  }
</style>
