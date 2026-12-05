<script lang="ts">
  import type { EditingModeSetting } from '@mdx/core';
  import type { FormattingState, ToolboxAction } from '@mdx/editor';
  import type { Translator } from '@mdx/i18n';
  import { tick } from 'svelte';
  import ContextMenu from '../../components/ContextMenu.svelte';
  import type { ContextMenuItem, ContextMenuRequest } from '../../components/ContextMenuItem';
  import { groupsThatFit, toolbarFocusAfter } from '../../components/toolbarKeyboard';
  import { TOOLBOX_ICONS } from './toolboxIcons';
  import {
    TOOLBOX_GROUPS,
    ariaShortcutOf,
    headingMenuItems,
    headingMenuLabel,
    isPressable,
    isPressed,
    mathMenuItems,
    overflowMenuItems,
    tooltipOf,
    type ToolboxControl,
  } from './toolboxItems';

  type MenuChoice = ToolboxAction | 'richText';
  type MenuSource = 'headingMenu' | 'mathMenu' | 'more';

  /** Room kept for the More formatting island before it has been drawn and can be measured. */
  const MORE_ISLAND_WIDTH_PX = 42;
  /** More formatting stays the remembered control however many buttons the layout shows before it. */
  const MORE_FORMATTING_FOCUS_INDEX = Number.POSITIVE_INFINITY;

  interface Props {
    formatting: FormattingState | undefined;
    editingMode: EditingModeSetting;
    translator: Translator;
    /** Runs a control's command on the editor's selection. */
    onRun: (action: ToolboxAction) => void;
    onToggleEditingMode: () => void;
    /** Escape, and closing a menu opened with the pointer, return to the editor at its selection. */
    onReturnToEditor: () => void;
  }

  const { formatting, editingMode, translator, onRun, onToggleEditingMode, onReturnToEditor }: Props =
    $props();

  let toolbar: HTMLElement | undefined = $state();
  let focusIndex = $state(0);
  let shownGroupCount = $state(TOOLBOX_GROUPS.length);
  let menu:
    | {
        source: MenuSource;
        position: ContextMenuRequest;
        isFromKeyboard: boolean;
        opener: HTMLElement;
      }
    | undefined = $state();
  const groupWidths: number[] = [];

  const shownGroups = $derived(TOOLBOX_GROUPS.slice(0, shownGroupCount));
  const hiddenGroups = $derived(TOOLBOX_GROUPS.slice(shownGroupCount));
  const shownControlCount = $derived(shownGroups.flat().length);
  /** More formatting is the last control while any group is hidden. */
  const lastControlIndex = $derived(hiddenGroups.length > 0 ? shownControlCount : shownControlCount - 1);
  /** A button that moved into More formatting hands its Tab stop to More formatting. */
  const tabStopIndex = $derived(Math.min(focusIndex, lastControlIndex));

  function controls(): HTMLElement[] {
    return toolbar ? [...toolbar.querySelectorAll<HTMLElement>('[data-toolbox-control]')] : [];
  }

  function hasCommandModifier(event: KeyboardEvent): boolean {
    return event.ctrlKey || event.altKey || event.metaKey;
  }

  function moveFocus(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onReturnToEditor();
      return;
    }
    if (hasCommandModifier(event)) return;
    const all = controls();
    const index = event.target instanceof HTMLElement ? all.indexOf(event.target) : -1;
    const isRightToLeft = toolbar ? globalThis.getComputedStyle(toolbar).direction === 'rtl' : false;
    const next = toolbarFocusAfter(event.key, {
      index: Math.max(index, 0),
      count: all.length,
      isRightToLeft,
    });
    if (next === undefined) return;
    event.preventDefault();
    focusIndex = next;
    all[next]?.focus();
  }

  /** A pointer press must not take the focus or the selection from the editor. */
  function keepEditorFocus(event: MouseEvent) {
    event.preventDefault();
  }

  function openMenu(event: MouseEvent | KeyboardEvent, source: MenuSource) {
    const opener = event.currentTarget;
    if (!(opener instanceof HTMLElement)) return;
    const bounds = opener.getBoundingClientRect();
    menu = {
      source,
      position: { x: bounds.left, y: bounds.bottom },
      isFromKeyboard: event.detail === 0,
      opener,
    };
  }

  function openMenuWithDown(event: KeyboardEvent, source: MenuSource) {
    if (event.key !== 'ArrowDown' || event.isComposing || hasCommandModifier(event)) return;
    event.preventDefault();
    openMenu(event, source);
  }

  function choose(choice: MenuChoice) {
    const opened = menu;
    menu = undefined;
    if (choice === 'richText') onToggleEditingMode();
    else onRun(choice);
    if (opened?.isFromKeyboard) opened.opener.focus();
    else onReturnToEditor();
  }

  function closeMenu() {
    const opened = menu;
    // The menu closes again as the focus leaves it, and after a choice it closes itself.
    if (!opened) return;
    menu = undefined;
    void tick().then(() => {
      if (hasFocusMovedElsewhere(opened.opener.ownerDocument)) return;
      if (opened.isFromKeyboard) opened.opener.focus();
      else onReturnToEditor();
    });
  }

  function labelOf(control: ToolboxControl): string {
    if (control.kind === 'button') return translator.translate(control.labelKey);
    if (control.kind === 'headingMenu') return headingMenuLabel(formatting, translator);
    return translator.translate(
      control.kind === 'mathMenu' ? 'editor.toolbox.mathChoices' : 'editor.toolbox.richText',
    );
  }

  function iconOf(control: ToolboxControl): readonly string[] {
    if (control.kind === 'button') return TOOLBOX_ICONS[control.action] ?? [];
    if (control.kind === 'headingMenu') return TOOLBOX_ICONS.heading ?? [];
    return (control.kind === 'mathMenu' ? TOOLBOX_ICONS.mathChoices : TOOLBOX_ICONS.richText) ?? [];
  }

  const overflowItems = $derived(
    overflowMenuItems(hiddenGroups, translator, { formatting, isRichText: editingMode === 'richText' }),
  );

  function menuItemsOf(source: MenuSource): ContextMenuItem<MenuChoice>[] {
    if (source === 'headingMenu') return headingMenuItems(translator);
    if (source === 'mathMenu') return mathMenuItems(translator);
    return overflowItems;
  }

  function measureIslands(element: HTMLElement) {
    const style = globalThis.getComputedStyle(element);
    const gapPx = Number.parseFloat(style.columnGap) || 0;
    const paddingPx =
      (Number.parseFloat(style.paddingInlineStart) || 0) + (Number.parseFloat(style.paddingInlineEnd) || 0);
    for (const group of element.querySelectorAll<HTMLElement>('[data-toolbox-group]')) {
      groupWidths[Number(group.dataset.toolboxGroup)] = group.getBoundingClientRect().width + gapPx;
    }
    const moreWidth =
      element.querySelector('[data-toolbox-more]')?.getBoundingClientRect().width ?? MORE_ISLAND_WIDTH_PX;
    const fittingGroupCount = groupsThatFit(groupWidths, element.clientWidth - paddingPx, moreWidth);
    if (fittingGroupCount !== shownGroupCount) applyGroupCount(element, fittingGroupCount);
  }

  function applyGroupCount(element: HTMLElement, groupCount: number) {
    if (menu && !isOpenerShownIn(menu.opener, groupCount)) closeMenuForNewLayout();
    const focusedControl = focusedControlIn(element);
    shownGroupCount = groupCount;
    if (focusedControl) void tick().then(() => keepFocusInToolbar(focusedControl));
  }

  function focusedControlIn(element: HTMLElement): HTMLElement | undefined {
    const focused = element.ownerDocument.activeElement;
    return focused instanceof HTMLElement &&
      element.contains(focused) &&
      focused.matches('[data-toolbox-control]')
      ? focused
      : undefined;
  }

  /** A focused element that leaves the page drops the focus to the body, where no other control has taken it. */
  function hasFocusMovedElsewhere(page: Document): boolean {
    return page.activeElement !== page.body;
  }

  /** The focus follows the Tab stop as buttons move in and out of More formatting, and the toolbar still remembers the button. */
  function keepFocusInToolbar(previouslyFocused: HTMLElement) {
    const tabStop = controls()[tabStopIndex];
    if (!tabStop || tabStop === previouslyFocused || !isFocusStillOn(previouslyFocused)) return;
    const rememberedIndex = focusIndex;
    tabStop.focus();
    focusIndex = rememberedIndex;
  }

  function isFocusStillOn(previouslyFocused: HTMLElement): boolean {
    const page = previouslyFocused.ownerDocument;
    return previouslyFocused.isConnected
      ? page.activeElement === previouslyFocused
      : !hasFocusMovedElsewhere(page);
  }

  /** More formatting counts as gone: the items under the focus change with the layout. */
  function isOpenerShownIn(opener: HTMLElement, groupCount: number): boolean {
    const group = opener.closest<HTMLElement>('[data-toolbox-group]')?.dataset.toolboxGroup;
    return group !== undefined && Number(group) < groupCount;
  }

  function closeMenuForNewLayout() {
    menu = undefined;
    onReturnToEditor();
  }

  /** Islands move into More formatting from the right when the toolbar is narrower than all of them. */
  $effect(() => {
    const element = toolbar;
    if (!element || typeof globalThis.ResizeObserver !== 'function') return;
    const observer = new globalThis.ResizeObserver(() => measureIslands(element));
    observer.observe(element);
    return () => observer.disconnect();
  });
</script>

<div
  class="formatting-toolbar"
  role="toolbar"
  tabindex="-1"
  aria-label={translator.translate('editor.toolbox.label')}
  bind:this={toolbar}
  onkeydown={moveFocus}
>
  {#each shownGroups as group, groupIndex (groupIndex)}
    <div class="island" data-toolbox-group={groupIndex}>
      {#each group as control (control)}
        {@const index = shownGroups.slice(0, groupIndex).flat().length + group.indexOf(control)}
        {#if control.kind === 'button'}
          <button
            data-toolbox-control
            tabindex={index === tabStopIndex ? 0 : -1}
            aria-label={labelOf(control)}
            title={tooltipOf(control.action, translator, control.labelKey)}
            aria-keyshortcuts={ariaShortcutOf(control.action)}
            aria-pressed={isPressable(control.action) ? isPressed(control.action, formatting) : undefined}
            onmousedown={keepEditorFocus}
            onfocus={() => (focusIndex = index)}
            onclick={() => onRun(control.action)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {#each iconOf(control) as path (path)}<path d={path} />{/each}
            </svg>
          </button>
        {:else if control.kind === 'richText'}
          <button
            data-toolbox-control
            tabindex={index === tabStopIndex ? 0 : -1}
            aria-label={labelOf(control)}
            title={labelOf(control)}
            aria-pressed={editingMode === 'richText'}
            onmousedown={keepEditorFocus}
            onfocus={() => (focusIndex = index)}
            onclick={onToggleEditingMode}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {#each iconOf(control) as path (path)}<path d={path} />{/each}
            </svg>
          </button>
        {:else}
          <button
            data-toolbox-control
            data-toolbox-split={control.kind === 'mathMenu' ? '' : undefined}
            tabindex={index === tabStopIndex ? 0 : -1}
            aria-label={labelOf(control)}
            title={labelOf(control)}
            aria-haspopup="menu"
            aria-expanded={menu?.source === control.kind}
            onmousedown={keepEditorFocus}
            onfocus={() => (focusIndex = index)}
            onclick={(event: MouseEvent) => openMenu(event, control.kind)}
            onkeydown={(event: KeyboardEvent) => openMenuWithDown(event, control.kind)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {#each iconOf(control) as path (path)}<path d={path} />{/each}
            </svg>
          </button>
        {/if}
      {/each}
    </div>
  {/each}
  {#if hiddenGroups.length > 0}
    {@const moreLabel = translator.translate('editor.toolbox.more')}
    <div class="island" data-toolbox-more>
      <button
        data-toolbox-control
        tabindex={shownControlCount === tabStopIndex ? 0 : -1}
        aria-label={moreLabel}
        title={moreLabel}
        aria-haspopup="menu"
        aria-expanded={menu?.source === 'more'}
        onmousedown={keepEditorFocus}
        onfocus={() => (focusIndex = MORE_FORMATTING_FOCUS_INDEX)}
        onclick={(event: MouseEvent) => openMenu(event, 'more')}
        onkeydown={(event: KeyboardEvent) => openMenuWithDown(event, 'more')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {#each TOOLBOX_ICONS.more ?? [] as path (path)}<path d={path} />{/each}
        </svg>
      </button>
    </div>
  {/if}
</div>

{#if menu}
  <ContextMenu
    label={translator.translate('editor.toolbox.label')}
    items={menuItemsOf(menu.source)}
    position={menu.position}
    onChoose={choose}
    onClose={closeMenu}
  />
{/if}

<style>
  .formatting-toolbar {
    display: flex;
    flex: none;
    gap: var(--space-2);
    align-items: center;
    min-width: 0;
    overflow: hidden;
    padding-block: var(--space-1);
    padding-inline: var(--space-3) var(--space-2);
    border-block-end: 1px solid var(--color-border);
  }

  .island {
    display: flex;
    flex: none;
    gap: 2px;
    align-items: center;
    padding: var(--island-padding);
    border: 1px solid var(--color-border);
    border-radius: var(--island-radius);
    background: var(--color-surface-raised);
  }

  button {
    display: inline-grid;
    place-items: center;
    width: var(--island-button-size);
    height: var(--island-button-size);
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--island-button-radius);
    background: none;
    color: var(--color-text-secondary);
    transition:
      background-color var(--motion-fast) ease-out,
      border-color var(--motion-fast) ease-out,
      color var(--motion-fast) ease-out;
  }

  button[data-toolbox-split] {
    width: calc(var(--island-button-size) / 2);
    margin-inline-start: -2px;
  }

  button:hover {
    background: var(--color-surface-hover);
    color: var(--color-text);
  }

  button[aria-pressed='true'] {
    border-color: var(--color-accent);
    background: var(--color-surface-selected);
    color: var(--color-accent);
  }

  button[aria-expanded='true'] {
    background: var(--color-surface-hover);
    color: var(--color-text);
  }

  button:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: -2px;
  }

  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  @media (forced-colors: active) {
    button[aria-pressed='true'],
    button[aria-pressed='true']:hover {
      forced-color-adjust: none;
      border-color: Highlight;
      background: Highlight;
      color: HighlightText;
    }

    button[aria-pressed='true']:focus-visible {
      outline-color: HighlightText;
    }

    button[aria-expanded='true'] {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }
  }
</style>
