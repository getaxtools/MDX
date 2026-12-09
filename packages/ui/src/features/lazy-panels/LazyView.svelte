<script lang="ts" generics="View">
  import { onMount, tick, type Snippet } from 'svelte';
  import { HeldKeyPresses } from './HeldKeyPresses';
  import type { LazyModule } from './LazyModule';

  interface Props {
    module: LazyModule<View>;
    /** Keys pressed while the code loads go to the view once it shows. */
    shouldHoldKeys?: boolean;
    /** As under a modal dialog, the page takes no click while the code loads. */
    isModal?: boolean;
    onPressedOutside?: () => void;
    onFailed: () => void;
    children: Snippet<[View]>;
  }

  let {
    module,
    shouldHoldKeys = false,
    isModal = false,
    onPressedOutside,
    onFailed,
    children,
  }: Props = $props();

  let arrivedView = $state.raw<View>();
  let hasFailed = $state(false);
  let placeholder = $state<HTMLElement>();
  const view = $derived(arrivedView ?? module.loaded);

  onMount(() => {
    if (module.loaded !== undefined) return undefined;
    const heldKeys = new HeldKeyPresses();
    const opener = globalThis.document.activeElement;
    // Nothing typed, pasted or composed while the code loads may reach the page.
    if (shouldHoldKeys) {
      placeholder?.focus();
      heldKeys.hold();
    }
    function giveFocusBack() {
      if (globalThis.document.activeElement === placeholder && opener instanceof HTMLElement) opener.focus();
    }
    let isShown = true;
    module.load().then(
      async (loaded) => {
        if (!isShown) return;
        giveFocusBack();
        arrivedView = loaded;
        await tick();
        heldKeys.replay();
      },
      () => {
        heldKeys.release();
        giveFocusBack();
        hasFailed = true;
        if (isShown) onFailed();
      },
    );
    return () => {
      isShown = false;
      heldKeys.release();
      giveFocusBack();
    };
  });

  function keepFocus(event: MouseEvent) {
    event.preventDefault();
  }
</script>

{#if view !== undefined}
  {@render children(view)}
{:else if isModal && !hasFailed}
  <div
    bind:this={placeholder}
    class="loading-cover"
    role="presentation"
    tabindex="-1"
    aria-busy="true"
    onmousedown={keepFocus}
    onpointerdown={() => onPressedOutside?.()}
  ></div>
{:else if shouldHoldKeys && !hasFailed}
  <div bind:this={placeholder} class="loading-place" tabindex="-1" aria-busy="true"></div>
{/if}

<style>
  .loading-cover {
    position: fixed;
    inset: 0;
    z-index: 20;
    cursor: progress;
  }

  .loading-cover:focus,
  .loading-place:focus {
    outline: none;
  }
</style>
