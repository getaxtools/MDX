<script lang="ts">
  import { canZoomIn, canZoomOut, readableWebAddress, wordGoalProgress } from '@mdx/core';
  import type { MessageKey, Translator } from '@mdx/i18n';
  import { isRemoteLocation } from '@mdx/platform';
  import WebDocumentStatus from '../remote-documents/WebDocumentStatus.svelte';
  import type { WebDocumentStatusCommand } from '../remote-documents/webAddressCommands';
  import ContextMenu from '../../components/ContextMenu.svelte';
  import KindIcon from '../control-wheel/KindIcon.svelte';
  import { KIND_ICONS, kindColourOf, kindNameOf } from '../control-wheel/kindPresentation';
  import {
    COMMAND_SHORTCUTS,
    shortcutLabelFor,
    tooltipWithShortcut,
    type CommandShortcut,
  } from '../shortcuts/commandShortcuts';
  import { contextMenuPosition, type ContextMenuRequest } from '../../components/ContextMenuItem';
  import {
    DETECT_ENCODING_ITEM,
    encodingMenuItems,
    type EncodingMenuItemId,
  } from '../encodings/reopenEncodings';
  import type { RenderedActiveDocument } from '../viewer/ViewerController';
  import type { ControlWheelButton } from './ControlWheelButton';
  import InjectionCheckBadge from '../prompt-injection/InjectionCheckBadge.svelte';
  import type { InjectionCheckView } from '../prompt-injection/InjectionCheckActions';

  interface Props {
    document: RenderedActiveDocument | undefined;
    zoomPercent: number;
    isSourceView: boolean;
    isEditing?: boolean;
    hasUnsavedChanges?: boolean;
    translator: Translator;
    controlWheelButton?: ControlWheelButton | undefined;
    /** Cursors in the editor; more than one is shown and announced. */
    cursorCount?: number;
    /** The active document's word goal, if it has one. */
    wordGoal?: number | undefined;
    /** Words added (or, when negative, removed) since the document was first shown in this session. */
    wordsThisSession?: number;
    /** Words in the selection, shown while text is selected. */
    selectedWords?: number;
    /** A word on something the app is doing, such as moving the notes folder; also announced. */
    statusMessage?: string | undefined;
    onShowWordGoal?: () => void;
    onResetZoom: () => void;
    onZoomIn?: () => void;
    onZoomOut?: () => void;
    /** The shortcuts in effect, named in the zoom tooltips. */
    shortcuts?: readonly CommandShortcut[];
    onReopenWithEncoding?: (encoding: string | undefined) => void;
    /** The prompt injection check of the shown document; the badge shows once it has finished. */
    injectionCheck?: InjectionCheckView | undefined;
    onShowInjectionCheck?: () => void;
    /** The shown Notes workspace's protected section is unlocked, so a Lock button is shown. */
    isProtectedSectionUnlocked?: boolean;
    isWebTurnedOffByOrganization?: boolean;
    /** Called when the reader asks for the images the document held back to be loaded. */
    onLoadRemoteImages?: (() => void) | undefined;
    onLockProtectedNotes?: () => void;
    onWebDocumentCommand?: (command: WebDocumentStatusCommand) => void;
  }

  const {
    document,
    zoomPercent,
    isSourceView,
    isEditing = false,
    hasUnsavedChanges = false,
    translator,
    controlWheelButton,
    cursorCount = 1,
    wordGoal,
    wordsThisSession = 0,
    selectedWords = 0,
    statusMessage,
    onShowWordGoal = () => undefined,
    onResetZoom,
    onZoomIn = () => undefined,
    onZoomOut = () => undefined,
    shortcuts = COMMAND_SHORTCUTS,
    onReopenWithEncoding = () => undefined,
    injectionCheck,
    onShowInjectionCheck = () => undefined,
    isProtectedSectionUnlocked = false,
    isWebTurnedOffByOrganization = false,
    onLoadRemoteImages,
    onLockProtectedNotes = () => undefined,
    onWebDocumentCommand = () => undefined,
  }: Props = $props();

  let encodingMenuRequest: ContextMenuRequest | undefined = $state();
  let zoomOutButton: HTMLButtonElement | undefined = $state();
  let zoomInButton: HTMLButtonElement | undefined = $state();
  let lastZoomStep: 'zoomIn' | 'zoomOut' | undefined;

  function stepZoom(step: 'zoomIn' | 'zoomOut') {
    lastZoomStep = step;
    if (step === 'zoomIn') onZoomIn();
    else onZoomOut();
  }

  $effect(() => {
    const isAtHighest = !canZoomIn(zoomPercent);
    const isAtLowest = !canZoomOut(zoomPercent);
    if (lastZoomStep === 'zoomIn' && isAtHighest) zoomOutButton?.focus();
    if (lastZoomStep === 'zoomOut' && isAtLowest) zoomInButton?.focus();
    lastZoomStep = undefined;
  });

  function chooseEncoding(itemId: EncodingMenuItemId) {
    onReopenWithEncoding(itemId === DETECT_ENCODING_ITEM ? undefined : itemId);
  }

  const blockedImageCount = $derived(document?.blockedImageCount ?? 0);

  const modeKey = $derived.by(() => {
    if (isEditing) return 'statusBar.mode.editing';
    return isSourceView ? 'statusBar.mode.source' : 'statusBar.mode.preview';
  });

  const details = $derived(
    document
      ? [
          translator.translate(modeKey),
          ...(hasUnsavedChanges ? [translator.translate('statusBar.unsaved')] : []),
          ...(selectedWords > 0
            ? [translator.translate('statusBar.selectedWords', { count: selectedWords })]
            : []),
          translator.translate('statusBar.characters', { count: document.statistics.characters }),
          translator.translate('statusBar.readingTime', { minutes: document.statistics.readingMinutes }),
        ]
      : [],
  );
  const progress = $derived(
    document && wordGoal !== undefined ? wordGoalProgress(document.statistics.words, wordGoal) : undefined,
  );
  const sessionTooltip = $derived(
    wordsThisSession < 0
      ? translator.translate('statusBar.wordsRemovedThisSession', { count: -wordsThisSession })
      : translator.translate('statusBar.wordsThisSession', { count: wordsThisSession }),
  );
  const announcement = $derived(
    [
      cursorCount > 1 ? translator.translate('statusBar.cursors', { count: cursorCount }) : '',
      progress?.isReached ? translator.translate('statusBar.wordGoal.reached') : '',
      statusMessage ?? '',
    ]
      .filter(Boolean)
      .join(' '),
  );
  const encodingName = $derived(document?.encoding.toUpperCase() ?? '');
  function zoomTooltip(labelKey: MessageKey, kind: 'zoomIn' | 'zoomOut' | 'resetZoom'): string {
    return tooltipWithShortcut(
      translator.translate(labelKey),
      shortcutLabelFor({ kind }, translator, shortcuts),
    );
  }

  const isWebDocument = $derived(document !== undefined && isRemoteLocation(document));
  const location = $derived.by(() => {
    if (document?.isUntitled)
      return translator.translate('statusBar.notSaved', { fileName: document.fileName });
    if (document && isWebDocument) return readableWebAddress(document.canonicalKey) ?? document.canonicalKey;
    return document?.displayPath;
  });
</script>

<footer class="status-bar" data-focus-region aria-label={translator.translate('statusBar.label')}>
  <span class="location" title={location} dir={isWebDocument ? 'ltr' : undefined}>{location ?? ''}</span>
  <div class="details">
    <span role="status">{announcement}</span>
    {#if statusMessage}
      <span class="status-message" aria-hidden="true">{statusMessage}</span>
    {/if}
    {#each details as detail (detail)}
      <span>{detail}</span>
    {/each}
    {#if isProtectedSectionUnlocked}
      <span class="with-button">
        {translator.translate('protectedNotes.status.unlocked')}
        <button
          aria-label={translator.translate('protectedNotes.lock.command')}
          onclick={onLockProtectedNotes}
        >
          {translator.translate('protectedNotes.lock.button')}
        </button>
      </span>
    {/if}
    {#if blockedImageCount > 0}
      <span class="with-button">
        {translator.translate('statusBar.blockedImages', { count: blockedImageCount })}
        {#if onLoadRemoteImages}
          <button onclick={onLoadRemoteImages}>
            {translator.translate('statusBar.loadRemoteImages')}
          </button>
        {/if}
      </span>
    {/if}
    {#if document && isWebDocument}
      <WebDocumentStatus
        address={document.canonicalKey}
        fetchedAtMs={document.fetchedAtMs}
        isTurnedOffByOrganization={isWebTurnedOffByOrganization}
        {translator}
        onCommand={onWebDocumentCommand}
      />
    {/if}
    {#if document && injectionCheck}
      <InjectionCheckBadge check={injectionCheck} {translator} onShow={onShowInjectionCheck} />
    {/if}
    {#if document}
      <button class="words" title={sessionTooltip} aria-haspopup="dialog" onclick={onShowWordGoal}>
        {#if progress}
          {translator.translate('statusBar.wordGoal', { words: progress.words, goal: progress.goal })}
          <span
            class="goal-progress"
            role="progressbar"
            aria-label={translator.translate('wordGoal.title')}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={progress.percent}
          >
            <span class="goal-fill" style:width="{progress.percent}%"></span>
          </span>
        {:else}
          {translator.translate('statusBar.words', { count: document.statistics.words })}
        {/if}
      </button>
      <button
        title={translator.translate('statusBar.chooseEncoding', { encoding: encodingName })}
        aria-haspopup="menu"
        disabled={document.isUntitled || isWebDocument}
        onclick={(event) => (encodingMenuRequest = contextMenuPosition(event))}
      >
        {translator.translate('statusBar.encoding', { encoding: encodingName })}
      </button>
      <span>
        {translator.translate('statusBar.lineEnding', {
          lineEnding: translator.translate(`statusBar.lineEnding.${document.lineEnding}`),
        })}
      </span>
    {/if}
    {#if controlWheelButton}
      {@const kind = kindNameOf(controlWheelButton.activeKindId, translator)}
      <button
        class="control-wheel"
        title={tooltipWithShortcut(translator.translate('controlWheel.show'), controlWheelButton.shortcut)}
        aria-label={translator.translate('statusBar.controlWheel', { kind })}
        aria-haspopup="dialog"
        style:--kind-colour={kindColourOf(controlWheelButton.activeKindId)}
        onclick={controlWheelButton.onShowControlWheel}
      >
        <KindIcon paths={KIND_ICONS[controlWheelButton.activeKindId]} />
        {kind}
      </button>
    {/if}
    {#if document}
      <span class="zoom-stepper">
        <button
          bind:this={zoomOutButton}
          class="zoom-step"
          title={zoomTooltip('menu.view.zoomOut', 'zoomOut')}
          aria-label={translator.translate('menu.view.zoomOut')}
          disabled={!canZoomOut(zoomPercent)}
          onclick={() => stepZoom('zoomOut')}
        >
          −
        </button>
        <button
          class="zoom-value"
          title={zoomTooltip('menu.view.resetZoom', 'resetZoom')}
          aria-label={translator.translate('statusBar.resetZoom', { percent: zoomPercent })}
          onclick={onResetZoom}
        >
          {translator.translate('statusBar.zoom', { percent: zoomPercent })}
        </button>
        <button
          bind:this={zoomInButton}
          class="zoom-step"
          title={zoomTooltip('menu.view.zoomIn', 'zoomIn')}
          aria-label={translator.translate('menu.view.zoomIn')}
          disabled={!canZoomIn(zoomPercent)}
          onclick={() => stepZoom('zoomIn')}
        >
          +
        </button>
      </span>
    {/if}
  </div>
</footer>
{#if encodingMenuRequest}
  <ContextMenu
    label={translator.translate('encoding.menu.label')}
    items={encodingMenuItems(translator)}
    position={encodingMenuRequest}
    onChoose={chooseEncoding}
    onClose={() => (encodingMenuRequest = undefined)}
  />
{/if}

<style>
  .with-button {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }

  .status-bar {
    display: flex;
    gap: var(--space-4);
    align-items: center;
    justify-content: space-between;
    min-height: 1.5rem;
    padding: 0 var(--space-3);
    border-top: 1px solid var(--color-border);
    background: var(--color-surface);
    color: var(--color-text-secondary);
    font-family: var(--font-ui);
    font-size: var(--text-size-small);
  }

  .location {
    flex: 1 1 0;
    overflow: hidden;
    min-width: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .location[dir='ltr'] {
    unicode-bidi: isolate;
  }

  .details {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0 var(--space-4);
    align-items: center;
    min-width: 0;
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

  .control-wheel {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
  }

  .control-wheel :global(svg) {
    width: 1rem;
    height: 1rem;
    color: var(--kind-colour);
  }

  .zoom-stepper {
    display: inline-flex;
    align-items: center;
  }

  .zoom-stepper button {
    min-width: 1.5rem;
  }

  .zoom-value {
    min-width: 4ch;
    font-variant-numeric: tabular-nums;
  }

  .zoom-step:disabled {
    color: var(--color-text-tertiary);
  }

  @media (forced-colors: active) {
    .zoom-step:disabled {
      color: GrayText;
    }
  }

  .words {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
  }

  .goal-progress {
    display: inline-block;
    width: 3rem;
    height: 0.375rem;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    overflow: hidden;
  }

  .goal-fill {
    display: block;
    height: 100%;
    background: var(--color-accent);
  }

  @media (forced-colors: active) {
    .goal-fill {
      background: Highlight;
    }
  }

  button:disabled {
    color: inherit;
  }

  button:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-text);
  }

  button:focus-visible {
    outline: 2px solid var(--color-focus);
  }
</style>
