<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import LazyView from './LazyView.svelte';

  /** The loaded "code" is the label of a field that takes the focus when it shows, as a dialog's first field does. */
  let props: Omit<ComponentProps<typeof LazyView<string>>, 'children'> = $props();

  function focus(field: HTMLInputElement) {
    field.focus();
  }
</script>

<LazyView {...props}>
  {#snippet children(label: string)}
    <input use:focus aria-label={label} />
  {/snippet}
</LazyView>
