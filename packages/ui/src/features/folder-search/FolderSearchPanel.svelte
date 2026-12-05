<script lang="ts">
  import {
    DEFAULT_SPEC_SEARCH_FILTER,
    SPEC_SEARCH_SCOPES,
    type SpecSearchFilter,
    type SpecSearchScope,
  } from '@mdx/core';
  import type { Translator } from '@mdx/i18n';
  import type { FolderSearchResults, LineMatch, NotesIndexStatus, TextSearchOptions } from '@mdx/platform';
  import { untrack } from 'svelte';
  import { previewParts } from './previewParts';

  interface Props {
    translator: Translator;
    /** Goes up each time the search box should get the keyboard focus. */
    focusRequest?: number | undefined;
    hasFolders: boolean;
    /** `specFilter` is given only in a Spec viewer workspace. */
    onSearch: (
      query: string,
      options: TextSearchOptions,
      specFilter?: SpecSearchFilter,
    ) => Promise<FolderSearchResults>;
    onOpenMatch: (path: string, query: string, options: TextSearchOptions) => void;
    /** A Notes workspace searches its index, which ignores case and accents and takes filters. */
    isNotesSearch?: boolean;
    /** A Spec viewer workspace searches the documents of its spec projects, limited to a scope. */
    isSpecSearch?: boolean;
    notesIndexStatus?: NotesIndexStatus | undefined;
    /** Put in the search box and searched when the box next gets the focus, such as `tag:work`. */
    requestedQuery?: string | undefined;
  }

  const {
    translator,
    focusRequest,
    hasFolders,
    onSearch,
    onOpenMatch,
    isNotesSearch = false,
    isSpecSearch = false,
    notesIndexStatus,
    requestedQuery,
  }: Props = $props();

  const TYPING_PAUSE_MS = 300;

  type SearchState =
    | { readonly kind: 'idle' }
    | { readonly kind: 'searching' }
    | { readonly kind: 'failed' }
    | { readonly kind: 'done'; readonly results: FolderSearchResults; readonly query: string };

  let query = $state('');
  let isCaseSensitive = $state(false);
  let isWholeWord = $state(false);
  let specScope = $state<SpecSearchScope>(DEFAULT_SPEC_SEARCH_FILTER.scope);
  let isArchiveIncluded = $state(DEFAULT_SPEC_SEARCH_FILTER.isArchiveIncluded);
  let searchState = $state.raw<SearchState>({ kind: 'idle' });
  let input: HTMLInputElement | undefined = $state();
  let latestSearch = 0;
  let pendingSearch: ReturnType<typeof globalThis.setTimeout> | undefined;
  let handledFocusRequest: number | undefined;

  // The effect also runs when the props are passed again unchanged, which must not take the focus.
  $effect(() => {
    if (focusRequest === undefined || focusRequest === handledFocusRequest) return;
    handledFocusRequest = focusRequest;
    const wanted = untrack(() => requestedQuery);
    if (wanted !== undefined) {
      query = wanted;
      void search();
    }
    input?.focus();
    input?.select();
  });

  $effect(() => () => globalThis.clearTimeout(pendingSearch));

  const options = $derived<TextSearchOptions>({ isCaseSensitive, isWholeWord });
  const matchCount = $derived(
    searchState.kind === 'done'
      ? searchState.results.documents.reduce((count, document) => count + document.matches.length, 0)
      : 0,
  );

  function scheduleSearch() {
    globalThis.clearTimeout(pendingSearch);
    pendingSearch = globalThis.setTimeout(() => void search(), TYPING_PAUSE_MS);
  }

  async function search() {
    globalThis.clearTimeout(pendingSearch);
    const searchedQuery = query;
    const searchNumber = ++latestSearch;
    if (searchedQuery.trim() === '') {
      searchState = { kind: 'idle' };
      return;
    }
    searchState = { kind: 'searching' };
    try {
      const results = await (isSpecSearch
        ? onSearch(searchedQuery, options, { scope: specScope, isArchiveIncluded })
        : onSearch(searchedQuery, options));
      if (searchNumber === latestSearch) searchState = { kind: 'done', results, query: searchedQuery };
    } catch {
      if (searchNumber === latestSearch) searchState = { kind: 'failed' };
    }
  }

  function toggleCaseSensitive() {
    isCaseSensitive = !isCaseSensitive;
    void search();
  }

  function toggleWholeWord() {
    isWholeWord = !isWholeWord;
    void search();
  }

  function handleInputKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      void search();
    }
  }

  function openMatch(path: string) {
    if (searchState.kind === 'done') onOpenMatch(path, searchState.query, options);
  }

  function lineLabel(match: LineMatch): string {
    return translator.translate('folderSearch.line', { number: match.lineNumber });
  }
</script>

<section class="folder-search" aria-labelledby="folder-search-heading">
  <h2 id="folder-search-heading">{translator.translate('folderSearch.title')}</h2>
  <div class="search-row">
    <input
      bind:this={input}
      bind:value={query}
      type="search"
      aria-label={translator.translate('folderSearch.input.label')}
      placeholder={translator.translate('folderSearch.input.label')}
      disabled={!hasFolders}
      oninput={scheduleSearch}
      onkeydown={handleInputKeydown}
    />
    {#if !isNotesSearch}
      <button
        class="option"
        aria-pressed={isCaseSensitive}
        aria-label={translator.translate('find.matchCase')}
        title={translator.translate('find.matchCase')}
        disabled={!hasFolders}
        onclick={toggleCaseSensitive}
        ><span class="symbol" aria-hidden="true" data-symbol={translator.translate('find.matchCase.symbol')}
        ></span></button
      >
      <button
        class="option"
        aria-pressed={isWholeWord}
        aria-label={translator.translate('find.wholeWord')}
        title={translator.translate('find.wholeWord')}
        disabled={!hasFolders}
        onclick={toggleWholeWord}
        ><span
          class="symbol whole-word"
          aria-hidden="true"
          data-symbol={translator.translate('find.wholeWord.symbol')}
        ></span></button
      >
    {/if}
  </div>
  {#if isSpecSearch}
    <div class="spec-filter">
      <label>
        {translator.translate('specViewer.search.scope.label')}
        <select bind:value={specScope} disabled={!hasFolders} onchange={() => void search()}>
          {#each SPEC_SEARCH_SCOPES as scope (scope)}
            <option value={scope}>{translator.translate(`specViewer.search.scope.${scope}`)}</option>
          {/each}
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          bind:checked={isArchiveIncluded}
          disabled={!hasFolders}
          onchange={() => void search()}
        />
        {translator.translate('specViewer.search.archive')}
      </label>
    </div>
  {/if}
  {#if isNotesSearch}
    <p class="hint">{translator.translate('notes.search.hint')}</p>
    {#if notesIndexStatus?.isBuilding}
      <p class="hint" role="status">
        {translator.translate('notes.search.indexing', {
          indexed: notesIndexStatus.indexed,
          total: notesIndexStatus.toIndex,
        })}
      </p>
    {/if}
  {/if}
  <p class="status" role="status">
    {#if !hasFolders}
      {translator.translate('folderSearch.noFolders')}
    {:else if searchState.kind === 'searching'}
      {translator.translate('folderSearch.searching')}
    {:else if searchState.kind === 'failed'}
      {translator.translate('folderSearch.failed')}
    {:else if searchState.kind === 'done' && matchCount === 0 && searchState.results.documents.length > 0}
      {translator.translate('notes.search.noteCount', { count: searchState.results.documents.length })}
    {:else if searchState.kind === 'done' && matchCount === 0}
      {translator.translate('folderSearch.noResults')}
    {:else if searchState.kind === 'done'}
      {translator.translate('folderSearch.resultCount', {
        matches: matchCount,
        documents: searchState.results.documents.length,
      })}
      {#if searchState.results.isIncomplete}
        {translator.translate('folderSearch.incomplete')}
      {/if}
    {/if}
    {#if searchState.kind === 'done' && (searchState.results.notSearchedOnlineOnly ?? 0) > 0}
      {translator.translate('notes.search.onlineOnly', {
        count: searchState.results.notSearchedOnlineOnly ?? 0,
      })}
    {/if}
  </p>
  {#if searchState.kind === 'done' && matchCount === 0 && searchState.results.documents.length > 0}
    <ul class="results" aria-label={translator.translate('folderSearch.results.label')}>
      {#each searchState.results.documents as document (document.location.canonicalKey)}
        <li>
          <button
            class="match"
            title={document.location.displayPath}
            onclick={() => openMatch(document.location.displayPath)}>{document.location.fileName}</button
          >
        </li>
      {/each}
    </ul>
  {:else if searchState.kind === 'done' && matchCount > 0}
    <ul class="results" aria-label={translator.translate('folderSearch.results.label')}>
      {#each searchState.results.documents as document (document.location.canonicalKey)}
        <li>
          <p class="document" title={document.location.displayPath}>{document.location.fileName}</p>
          <ul>
            {#each document.matches as match (match.lineNumber)}
              <li>
                <button class="match" onclick={() => openMatch(document.location.displayPath)}>
                  <span class="visually-hidden">{document.location.fileName}, {lineLabel(match)}:</span>
                  {#each previewParts(match) as part, index (index)}
                    {#if part.isMatch}<mark>{part.text}</mark>{:else}{part.text}{/if}
                  {/each}
                </button>
              </li>
            {/each}
          </ul>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .folder-search {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: var(--space-2) var(--space-3);
    overflow-y: auto;
    background: var(--color-surface);
    font-size: var(--text-size-body);
  }

  h2 {
    margin: var(--space-1) 0 var(--space-2);
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
    font-weight: 600;
  }

  .hint {
    margin: var(--space-1) 0 0;
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
  }

  .spec-filter {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    margin-top: var(--space-2);
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
  }

  .search-row {
    display: flex;
    gap: var(--space-1);
  }

  input {
    flex: 1;
    min-width: 0;
    height: 28px;
    box-sizing: border-box;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
    background: var(--color-background);
    color: var(--color-text);
    font: inherit;
  }

  input::placeholder {
    color: var(--color-text-tertiary);
  }

  input:focus {
    border-color: var(--color-focus);
  }

  .option {
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-xsmall);
    background: none;
    color: var(--color-text);
    font: inherit;
  }

  .option:hover {
    background: var(--color-surface-hover);
  }

  .option[aria-pressed='true'] {
    background: var(--color-surface-selected);
    color: var(--color-accent);
  }

  /* Drawn by CSS so the symbol is not text that the button's name would have to contain. */
  .symbol::before {
    content: attr(data-symbol);
  }

  .whole-word {
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .status {
    margin: var(--space-2) 0;
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
  }

  .results,
  .results ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .document {
    margin: var(--space-2) 0 var(--space-1);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .match {
    display: block;
    width: 100%;
    padding: var(--space-1) var(--space-2);
    padding-inline-start: var(--space-4);
    border: 0;
    border-radius: var(--radius-xsmall);
    background: none;
    color: var(--color-text);
    font: inherit;
    text-align: start;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .match:hover {
    background: var(--color-surface-hover);
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  mark {
    background: var(--color-mark-background);
    color: var(--color-mark-text);
  }

  :is(input, button):focus-visible {
    outline: 2px solid var(--color-focus);
  }

  @media (forced-colors: active) {
    .option[aria-pressed='true'] {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }

    .option[aria-pressed='true']:focus-visible {
      outline-color: CanvasText;
    }
  }
</style>
