<script lang="ts" generics="ItemId extends string">
  import type { ContextMenuItem } from './ContextMenuItem';

  interface Props {
    label: string;
    items: readonly ContextMenuItem<ItemId>[];
    position: { readonly x: number; readonly y: number };
    onChoose: (itemId: ItemId) => void;
    onClose: () => void;
  }

  const { label, items, position, onChoose, onClose }: Props = $props();

  let menuElement: HTMLDivElement | undefined = $state();
  const enabledButtons = () => [
    ...(menuElement?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []),
  ];

  $effect(() => enabledButtons()[0]?.focus());

  let shownPosition = $state({ x: 0, y: 0 });

  // A menu opened near the bottom or right edge, such as from the status bar, opens upwards or leftwards.
  $effect(() => {
    const bounds = menuElement?.getBoundingClientRect();
    const width = bounds?.width ?? 0;
    const height = bounds?.height ?? 0;
    shownPosition = {
      x: Math.max(0, Math.min(position.x, globalThis.innerWidth - width)),
      y: Math.max(0, Math.min(position.y, globalThis.innerHeight - height)),
    };
  });

  const MOVES: Readonly<Record<string, (index: number, count: number) => number>> = {
    ArrowDown: (index, count) => (index + 1) % count,
    ArrowUp: (index, count) => (index - 1 + count) % count,
    Home: () => 0,
    End: (_index, count) => count - 1,
  };

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      onClose();
      return;
    }
    const move = MOVES[event.key];
    if (!move) return;
    event.preventDefault();
    const buttons = enabledButtons();
    const currentIndex = buttons.findIndex((button) => button === globalThis.document.activeElement);
    buttons[move(currentIndex, buttons.length)]?.focus();
  }

  function choose(itemId: ItemId) {
    onChoose(itemId);
    onClose();
  }

  function closeWhenFocusLeaves(event: FocusEvent) {
    if (!(event.relatedTarget instanceof Node) || !menuElement?.contains(event.relatedTarget)) onClose();
  }
</script>

<div
  bind:this={menuElement}
  class="context-menu"
  role="menu"
  aria-label={label}
  tabindex="-1"
  style:left="{shownPosition.x}px"
  style:top="{shownPosition.y}px"
  onkeydown={handleKeydown}
  onfocusout={closeWhenFocusLeaves}
>
  {#each items as item (item.id)}
    {#if item.hasSeparatorBefore}
      <div class="separator" role="separator"></div>
    {/if}
    <button
      role={item.isChecked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={item.isChecked}
      tabindex="-1"
      disabled={item.isDisabled}
      onpointermove={(event) => event.currentTarget.focus({ preventScroll: true })}
      onclick={() => choose(item.id)}
    >
      <span class="label">
        {#if item.isChecked !== undefined}
          <svg class="check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.5 3.5L13 4.5" /></svg>
        {/if}{item.label}
      </span>
      {#if item.shortcut}
        <span class="shortcut" aria-hidden="true">{item.shortcut}</span>
      {/if}
    </button>
  {/each}
</div>

<style>
  .context-menu {
    animation: fade-in var(--motion-fast) var(--easing-standard);
    position: fixed;
    z-index: 10;
    display: flex;
    flex-direction: column;
    min-width: 12rem;
    max-height: calc(100vh - 2 * var(--space-2));
    overflow-y: auto;
    padding: var(--space-1);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-large);
    background: var(--color-surface-raised);
    box-shadow: var(--shadow-medium);
  }

  button {
    display: flex;
    gap: var(--space-6);
    justify-content: space-between;
    align-items: center;
    min-height: 28px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-medium);
    background: none;
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-size-body);
    text-align: start;
  }

  button:focus:not(:disabled) {
    background: var(--color-surface-selected);
    outline: none;
  }

  button:disabled {
    color: var(--color-text-tertiary);
  }

  .label {
    display: inline-flex;
    gap: var(--space-2);
    align-items: center;
  }

  .check {
    flex: none;
    width: 1rem;
    height: 1rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
    visibility: hidden;
  }

  button[aria-checked='true'] .check {
    visibility: visible;
  }

  .shortcut {
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
    white-space: nowrap;
  }

  .separator {
    height: 1px;
    margin: var(--space-1) var(--space-2);
    background: var(--color-border);
  }

  @media (forced-colors: active) {
    button:focus:not(:disabled) {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }

    button:focus:not(:disabled) .shortcut {
      color: HighlightText;
    }

    .separator {
      background: CanvasText;
    }
  }

  @keyframes fade-in {
    from {
      opacity: 0;
    }
  }
</style>
