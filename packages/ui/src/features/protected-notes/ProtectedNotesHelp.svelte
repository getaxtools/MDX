<script lang="ts">
  import type { Translator } from '@mdx/i18n';
  import TreeChevron from '../folder-tree/TreeChevron.svelte';
  import {
    PROTECTED_NOTES_HELP_INTRO_KEY,
    PROTECTED_NOTES_HELP_SUMMARY_KEY,
    PROTECTED_NOTES_HELP_TOPICS,
  } from './protectedNotesHelpTopics';

  interface Props {
    /** Open while the settings search matches words of the help, so the match can be seen. */
    isOpenedBySearch: boolean;
    translator: Translator;
  }

  const { isOpenedBySearch, translator }: Props = $props();

  let isExpanded = $derived(isOpenedBySearch);
</script>

<div class="protected-notes-help">
  <button
    class="disclosure"
    aria-expanded={isExpanded}
    aria-controls="protected-notes-help-content"
    onclick={() => (isExpanded = !isExpanded)}
  >
    <TreeChevron {isExpanded} />
    {translator.translate(PROTECTED_NOTES_HELP_SUMMARY_KEY)}
  </button>
  {#if isExpanded}
    <div id="protected-notes-help-content">
      <p>{translator.translate(PROTECTED_NOTES_HELP_INTRO_KEY)}</p>
      {#each PROTECTED_NOTES_HELP_TOPICS as topic (topic.id)}
        <h4 id="protected-notes-help-{topic.id}">{translator.translate(topic.headingKey)}</h4>
        <ul aria-labelledby="protected-notes-help-{topic.id}">
          {#each topic.points as point (point.textKey)}
            <li>
              <strong>{translator.translate(point.termKey)}</strong>
              {translator.translate(point.textKey)}
            </li>
          {/each}
        </ul>
      {/each}
    </div>
  {/if}
</div>

<style>
  .protected-notes-help {
    padding: var(--space-2) 0;
    border-block-end: 1px solid var(--color-border);
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
  }

  .disclosure {
    display: flex;
    gap: var(--space-1);
    align-items: center;
    padding: 0;
    border: none;
    background: none;
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-size-body);
  }

  .disclosure:focus-visible {
    outline: 2px solid var(--color-focus);
  }

  p {
    margin: var(--space-2) 0 0;
  }

  h4 {
    margin: var(--space-3) 0 var(--space-1);
    color: var(--color-text);
    font-size: var(--text-size-small);
    font-weight: 600;
  }

  ul {
    margin: 0;
    padding-inline-start: var(--space-4);
  }

  li + li {
    margin-block-start: var(--space-1);
  }

  strong {
    color: var(--color-text);
    font-weight: 600;
  }
</style>
