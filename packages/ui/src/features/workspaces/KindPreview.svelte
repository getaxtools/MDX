<script lang="ts">
  import type { WorkspaceKindId } from '@mdx/core';
  import KindIcon from '../control-wheel/KindIcon.svelte';
  import { CHECK_ICON } from '../control-wheel/kindPresentation';

  interface Props {
    kindId: WorkspaceKindId;
  }

  const { kindId }: Props = $props();
</script>

<span class="stage" data-kind-preview={kindId} aria-hidden="true">
  {#if kindId === 'markdownViewer'}
    <span class="sheet document">
      <span class="bar heading" style:width="58%"></span>
      <span class="bar"></span>
      <span class="bar" style:width="92%"></span>
      <span class="bar" style:width="70%"></span>
      <span class="code">
        <span class="bar thin kind" style:width="50%"></span>
        <span class="bar thin" style:width="72%"></span>
      </span>
      <span class="bar" style:width="84%"></span>
    </span>
  {:else if kindId === 'notes'}
    <span class="notes">
      <span class="note-list">
        <span class="sheet current">
          <span class="bar ink" style:width="70%"></span>
          <span class="bar thin" style:width="90%"></span>
        </span>
        <span class="sheet">
          <span class="bar ink faint" style:width="55%"></span>
          <span class="bar thin" style:width="80%"></span>
        </span>
        <span class="sheet">
          <span class="bar ink faint" style:width="64%"></span>
          <span class="bar thin" style:width="70%"></span>
        </span>
      </span>
      <span class="sheet note">
        <span class="bar ink title" style:width="66%"></span>
        <span class="tags"><span style:width="36px"></span><span style:width="28px"></span></span>
        <span class="bar"></span>
        <span class="bar" style:width="88%"></span>
        <span class="bar" style:width="94%"></span>
        <span class="bar kind" style:width="52%"></span>
      </span>
    </span>
  {:else}
    <span class="spec">
      <span class="clip"></span>
      <span class="sheet">
        <span class="check-row"
          ><span class="box checked"><KindIcon paths={CHECK_ICON} /></span><span class="bar"></span></span
        >
        <span class="check-row"
          ><span class="box checked"><KindIcon paths={CHECK_ICON} /></span><span
            class="bar"
            style:flex="0 0 70%"
          ></span></span
        >
        <span class="check-row"><span class="box"></span><span class="bar" style:flex="0 0 82%"></span></span>
        <span class="check-row"><span class="box"></span><span class="bar" style:flex="0 0 58%"></span></span>
      </span>
    </span>
  {/if}
</span>

<style>
  span {
    display: block;
    box-sizing: border-box;
  }

  .stage {
    display: grid;
    place-items: center;
    block-size: var(--kind-stage-height, 190px);
    inline-size: 100%;
    border-radius: var(--radius-xlarge);
    background: color-mix(
      in srgb,
      var(--kind-colour) 12%,
      color-mix(in srgb, var(--color-text) 6%, var(--color-surface-raised))
    );
  }

  .sheet {
    border-radius: var(--radius-large);
    background: var(--color-surface-raised);
    box-shadow: var(--shadow-small);
  }

  .bar {
    block-size: 6px;
    border-radius: 3px;
    background: var(--color-border);
  }

  .bar.thin {
    block-size: 4px;
    border-radius: 2px;
  }

  .bar.heading {
    block-size: 10px;
    border-radius: var(--radius-xsmall);
    background: var(--kind-colour);
  }

  .bar.ink {
    background: var(--color-text);
    opacity: 0.8;
  }

  .bar.ink.faint {
    opacity: 0.4;
  }

  .bar.ink.title {
    block-size: 9px;
  }

  .bar.kind {
    background: var(--kind-colour);
    opacity: 0.75;
  }

  .document {
    display: flex;
    flex-direction: column;
    gap: 9px;
    inline-size: 62%;
    block-size: 74%;
    padding: 18px;
  }

  .code {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
    block-size: 34px;
    margin-block-start: var(--space-1);
    padding: 0 10px;
    border-radius: var(--radius-xsmall);
    background: var(--color-code-background);
  }

  .notes {
    display: flex;
    gap: 10px;
    inline-size: 74%;
    block-size: 72%;
  }

  .note-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    inline-size: 38%;
  }

  .note-list .sheet {
    display: flex;
    flex-direction: column;
    gap: 6px;
    block-size: 30%;
    padding: 10px;
    border-radius: 10px;
  }

  .note-list .current {
    border: 2px solid var(--kind-colour);
  }

  .note {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
  }

  .tags {
    display: flex;
    gap: 6px;
  }

  .tags span {
    block-size: 12px;
    border-radius: var(--radius-full);
    background: color-mix(in srgb, var(--kind-colour) 22%, var(--color-surface-raised));
  }

  .spec {
    position: relative;
    inline-size: 60%;
    block-size: 76%;
  }

  .clip {
    position: absolute;
    inset-block-start: -8px;
    inset-inline: 33%;
    z-index: 1;
    block-size: 16px;
    border-radius: var(--radius-xsmall);
    background: var(--kind-colour);
  }

  .spec .sheet {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    gap: 11px;
    padding: var(--space-6) 18px var(--space-4);
  }

  .check-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .check-row .bar {
    flex: 1;
  }

  .box {
    display: grid;
    flex: none;
    place-items: center;
    inline-size: 14px;
    block-size: 14px;
    border: 2px solid var(--color-border);
    border-radius: var(--radius-xsmall);
  }

  .box.checked {
    border: none;
    background: var(--kind-colour);
    color: var(--color-surface-raised);
  }

  .box :global(svg) {
    inline-size: 10px;
    block-size: 10px;
    stroke-width: 3;
  }

  @media (forced-colors: active) {
    .sheet,
    .code,
    .stage,
    .tags span {
      border: 1px solid CanvasText;
    }

    .bar {
      background: GrayText;
    }

    .bar.heading,
    .bar.kind,
    .bar.ink,
    .clip,
    .box.checked {
      background: CanvasText;
    }

    .box.checked {
      color: Canvas;
    }
  }
</style>
