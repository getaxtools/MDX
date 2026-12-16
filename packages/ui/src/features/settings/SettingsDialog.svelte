<script lang="ts">
  import {
    WORKSPACE_OVERRIDE_FIELDS,
    isRemoteImagesSetting,
    isWebDocumentCacheLimitMegabytes,
    MAX_WEB_DOCUMENT_CACHE_LIMIT_MEGABYTES,
    type ViewSettings,
    type WorkspaceOverrideField,
    type WorkspaceOverrides,
  } from '@mdx/core';
  import type { Translator } from '@mdx/i18n';
  import type { RemoteCacheSize } from '@mdx/platform';
  import type { WebDocumentCache } from './webDocumentCache';
  import Dialog from '../../components/Dialog.svelte';
  import { COMMAND_SHORTCUTS, type CommandShortcut } from '../shortcuts/commandShortcuts';
  import type { DesktopPlatform, ViewerCommand } from '../viewer/viewerCommands';
  import ShortcutSetting from './ShortcutSetting.svelte';
  import SnippetsSection from '../snippets/SnippetsSection.svelte';
  import {
    DEFAULT_NOTES_SETTINGS,
    EMPTY_SNIPPET_LIBRARY,
    matchesQuery,
    type NotesSettings,
    type SnippetLibrary,
  } from '@mdx/core';
  import NotesSettingsSection from '../notes/NotesSettingsSection.svelte';
  import ProtectedNotesHelp from '../protected-notes/ProtectedNotesHelp.svelte';
  import { protectedNotesHelpText } from '../protected-notes/protectedNotesHelpTopics';
  import {
    SETTING_SECTIONS,
    descriptionKeyOf,
    matchingSettings,
    type ChoiceSetting,
    type MinutesSetting,
    type SettingDefinition,
  } from './settingDefinitions';

  interface Props {
    settings: ViewSettings;
    /** Where the app keeps its data, shown in the Privacy section. */
    dataFolder: string;
    /** The keys each command has now, including the user's changes. */
    shortcuts?: readonly CommandShortcut[];
    platform?: DesktopPlatform;
    snippetLibrary?: SnippetLibrary;
    /** The shown workspace and the settings it overrides; absent without workspaces. */
    workspace?: { readonly name: string; readonly overrides: WorkspaceOverrides } | undefined;
    /** The folder of the shown Notes workspace; absent for other kinds. */
    notesFolder?: string | undefined;
    notesSettings?: NotesSettings | undefined;
    /** The offline copies of web documents; absent where the app opens none. */
    webDocumentCache?: WebDocumentCache | undefined;
    translator: Translator;
    onCommand: (command: ViewerCommand) => void;
    onClose: () => void;
  }

  const {
    settings,
    dataFolder,
    shortcuts = COMMAND_SHORTCUTS,
    platform = 'windows',
    snippetLibrary = EMPTY_SNIPPET_LIBRARY,
    workspace,
    notesFolder,
    notesSettings,
    webDocumentCache,
    translator,
    onCommand,
    onClose,
  }: Props = $props();

  let query = $state('');
  let searchInput: HTMLInputElement | undefined = $state();

  $effect(() => searchInput?.focus());

  const shownSettings = $derived(matchingSettings(query, translator));
  const isProtectedNotesHelpFound = $derived(
    query.trim() !== '' && matchesQuery(query, protectedNotesHelpText(translator)),
  );
  const shownSections = $derived(
    SETTING_SECTIONS.map((section) => ({
      section,
      settings: shownSettings.filter((setting) => setting.section === section),
    })).filter(
      ({ section, settings: sectionSettings }) =>
        sectionSettings.length > 0 || (section === 'protectedNotes' && isProtectedNotesHelpFound),
    ),
  );

  const isSnippetsShown = $derived(
    matchesQuery(
      query,
      [translator.translate('settings.section.snippets'), translator.translate('snippets.description')].join(
        ' ',
      ),
    ),
  );
  const isNotesShown = $derived(
    notesFolder !== undefined &&
      matchesQuery(
        query,
        [
          translator.translate('settings.section.notes'),
          translator.translate('settings.notes.description'),
          notesFolder,
        ].join(' '),
      ),
  );
  const privacyDescription = $derived(
    translator.translate('settings.privacy.description', { path: dataFolder }),
  );
  const isPrivacyShown = $derived(
    matchesQuery(
      query,
      [
        translator.translate('settings.section.privacy'),
        privacyDescription,
        translator.translate('privacy.clearAllData'),
        translator.translate('settings.remoteImages'),
        translator.translate('settings.remoteImages.description'),
        ...(webDocumentCache
          ? [
              translator.translate('settings.webDocumentCache.limit'),
              translator.translate('settings.webDocumentCache.limit.description'),
              translator.translate('settings.webDocumentCache.clear'),
            ]
          : []),
      ].join(' '),
    ),
  );

  const BYTES_PER_KILOBYTE = 1024;
  const BYTES_PER_MEGABYTE = BYTES_PER_KILOBYTE * BYTES_PER_KILOBYTE;
  const TENTHS_PER_UNIT = 10;
  let webDocumentCacheSize: RemoteCacheSize | undefined = $state();
  let webDocumentCacheMessage = $state('');

  $effect(() => void showWebDocumentCacheSize());
  $effect(() => webDocumentCache?.onLimitApplied?.(() => void showWebDocumentCacheSize()));

  async function showWebDocumentCacheSize() {
    webDocumentCacheSize = await webDocumentCache?.cacheSize().catch(() => undefined);
  }

  function megabytesOf(bytes: number): number {
    return Math.round((bytes / BYTES_PER_MEGABYTE) * TENTHS_PER_UNIT) / TENTHS_PER_UNIT;
  }

  async function clearWebDocumentCache() {
    try {
      const count = (await webDocumentCache?.clearCache()) ?? 0;
      webDocumentCacheMessage = translator.translate('settings.webDocumentCache.cleared', { count });
    } catch {
      webDocumentCacheMessage = translator.translate('settings.webDocumentCache.clearFailed');
    }
    await showWebDocumentCacheSize();
  }

  function chooseWebDocumentCacheLimit(event: Event & { currentTarget: HTMLInputElement }) {
    const megabytes = event.currentTarget.valueAsNumber;
    if (isWebDocumentCacheLimitMegabytes(megabytes))
      onCommand({ kind: 'setWebDocumentCacheLimit', megabytes });
    else event.currentTarget.value = String(settings.webDocumentCacheLimitMegabytes);
  }

  function chooseRemoteImages(event: Event & { currentTarget: HTMLSelectElement }) {
    const remoteImages = event.currentTarget.value;
    if (isRemoteImagesSetting(remoteImages)) onCommand({ kind: 'setRemoteImages', remoteImages });
  }

  function choose(setting: ChoiceSetting, event: Event & { currentTarget: HTMLSelectElement }) {
    const command = setting.commandFor(event.currentTarget.value);
    if (command) onCommand(command);
  }

  function shownMinutesOf(setting: MinutesSetting): number {
    const minutes = setting.minutesIn(settings);
    return minutes === 'never' ? setting.defaultMinutes : minutes;
  }

  function chooseMinutes(setting: MinutesSetting, event: Event & { currentTarget: HTMLInputElement }) {
    const command = setting.commandFor(event.currentTarget.valueAsNumber);
    if (command) onCommand(command);
    else event.currentTarget.value = String(shownMinutesOf(setting));
  }

  function chooseNever(setting: MinutesSetting, event: Event & { currentTarget: HTMLInputElement }) {
    const command = setting.commandFor(event.currentTarget.checked ? 'never' : setting.defaultMinutes);
    if (command) onCommand(command);
  }

  function overrideFieldOf(setting: SettingDefinition): WorkspaceOverrideField | undefined {
    return WORKSPACE_OVERRIDE_FIELDS.find((field) => field === setting.id);
  }

  function chooseScope(field: WorkspaceOverrideField, event: Event & { currentTarget: HTMLSelectElement }) {
    onCommand({
      kind: 'setWorkspaceOverride',
      field,
      isOverridden: event.currentTarget.value === 'workspace',
    });
  }

  function controlId(setting: SettingDefinition): string {
    return `setting-${setting.id}`;
  }
</script>

<Dialog
  title={translator.translate('settings.title')}
  closeLabel={translator.translate('dialog.close.label')}
  closeTooltip={translator.translate('dialog.close.tooltip')}
  isInformational
  {onClose}
>
  <input
    bind:this={searchInput}
    bind:value={query}
    class="search"
    type="search"
    aria-label={translator.translate('settings.search.label')}
    placeholder={translator.translate('settings.search.label')}
  />
  {#each shownSections as { section, settings: sectionSettings } (section)}
    <section aria-labelledby="settings-section-{section}">
      <h3 id="settings-section-{section}">{translator.translate(`settings.section.${section}`)}</h3>
      {#each sectionSettings as setting (setting.id)}
        {#if setting.kind === 'shortcut'}
          <ShortcutSetting {setting} {shortcuts} {platform} {translator} {onCommand} />
        {:else}
          <div class="setting">
            {#if setting.kind === 'choice'}
              <label for={controlId(setting)}>{translator.translate(setting.labelKey).replace('…', '')}</label
              >
              <select
                id={controlId(setting)}
                aria-describedby="{controlId(setting)}-description"
                value={setting.valueIn(settings)}
                onchange={(event) => choose(setting, event)}
              >
                {#each setting.choices(translator) as choice (choice.value)}
                  <option value={choice.value}>{choice.label}</option>
                {/each}
              </select>
              {@const overrideField = overrideFieldOf(setting)}
              {#if workspace && overrideField}
                <label class="scope-label" for="{controlId(setting)}-scope"
                  >{translator.translate('settings.scope.label')}</label
                >
                <select
                  id="{controlId(setting)}-scope"
                  class="scope"
                  value={overrideField in workspace.overrides ? 'workspace' : 'app'}
                  onchange={(event) => chooseScope(overrideField, event)}
                >
                  <option value="app">{translator.translate('settings.scope.allWorkspaces')}</option>
                  <option value="workspace"
                    >{translator.translate('settings.scope.thisWorkspace', { name: workspace.name })}</option
                  >
                </select>
              {/if}
            {:else if setting.kind === 'minutes'}
              {@const isNever = setting.minutesIn(settings) === 'never'}
              <label for={controlId(setting)}>{translator.translate(setting.labelKey)}</label>
              <input
                id={controlId(setting)}
                type="number"
                inputmode="numeric"
                min={setting.minMinutes}
                max={setting.maxMinutes}
                step="1"
                aria-describedby="{controlId(setting)}-description"
                value={shownMinutesOf(setting)}
                disabled={isNever}
                onchange={(event) => chooseMinutes(setting, event)}
              />
              <label class="toggle">
                <input
                  id="{controlId(setting)}-never"
                  type="checkbox"
                  aria-describedby="{controlId(setting)}-description"
                  checked={isNever}
                  onchange={(event) => chooseNever(setting, event)}
                />
                {translator.translate(setting.neverLabelKey)}
              </label>
            {:else if setting.kind === 'action'}
              <span class="label" id="{controlId(setting)}-label"
                >{translator.translate(setting.labelKey)}</span
              >
              <button
                id={controlId(setting)}
                class="beside-label"
                aria-describedby="{controlId(setting)}-label {controlId(setting)}-description"
                onclick={() => onCommand(setting.command)}
              >
                {translator.translate(setting.buttonLabelKey)}
              </button>
            {:else}
              <label class="toggle">
                <input
                  id={controlId(setting)}
                  type="checkbox"
                  aria-describedby="{controlId(setting)}-description"
                  checked={setting.isOnIn(settings)}
                  onchange={() => onCommand(setting.toggleCommand)}
                />
                {translator.translate(setting.labelKey)}
              </label>
            {/if}
            <p id="{controlId(setting)}-description" class="description">
              {translator.translate(descriptionKeyOf(setting, settings))}
            </p>
          </div>
        {/if}
      {/each}
      {#if section === 'protectedNotes'}
        <ProtectedNotesHelp isOpenedBySearch={isProtectedNotesHelpFound} {translator} />
      {/if}
    </section>
  {/each}
  {#if isSnippetsShown}
    <SnippetsSection library={snippetLibrary} {translator} {onCommand} />
  {/if}
  {#if isNotesShown && notesFolder !== undefined}
    <NotesSettingsSection
      folder={notesFolder}
      settings={notesSettings ?? DEFAULT_NOTES_SETTINGS}
      isDeletionConfirmed={settings.isNoteDeletionConfirmed}
      isLinkUpdateConfirmed={settings.isNoteLinkUpdateConfirmed}
      {translator}
      {onCommand}
    />
  {/if}
  {#if isPrivacyShown}
    <section aria-labelledby="settings-section-privacy">
      <h3 id="settings-section-privacy">{translator.translate('settings.section.privacy')}</h3>
      <div class="setting">
        <p id="settings-privacy-description" class="description">{privacyDescription}</p>
        <button
          aria-describedby="settings-privacy-description"
          onclick={() => onCommand({ kind: 'confirmClearAllData' })}
        >
          {translator.translate('privacy.clearAllData')}
        </button>
      </div>
      <div class="setting">
        <label for="setting-remoteImages">{translator.translate('settings.remoteImages')}</label>
        <select
          id="setting-remoteImages"
          aria-describedby="setting-remoteImages-description"
          value={settings.remoteImages}
          onchange={chooseRemoteImages}
        >
          <option value="ask">{translator.translate('settings.remoteImages.ask')}</option>
          <option value="always">{translator.translate('settings.remoteImages.always')}</option>
        </select>
        <p id="setting-remoteImages-description" class="description">
          {translator.translate('settings.remoteImages.description')}
        </p>
      </div>
      {#if webDocumentCache}
        <div class="setting">
          <label for="setting-webDocumentCacheLimit"
            >{translator.translate('settings.webDocumentCache.limit')}</label
          >
          <input
            id="setting-webDocumentCacheLimit"
            type="number"
            inputmode="numeric"
            min="0"
            max={MAX_WEB_DOCUMENT_CACHE_LIMIT_MEGABYTES}
            step="1"
            aria-describedby="setting-webDocumentCacheLimit-description"
            value={settings.webDocumentCacheLimitMegabytes}
            onchange={chooseWebDocumentCacheLimit}
          />
          <p id="setting-webDocumentCacheLimit-description" class="description">
            {translator.translate('settings.webDocumentCache.limit.description')}
          </p>
          {#if webDocumentCacheSize}
            <p class="description">
              {translator.translate('settings.webDocumentCache.size', {
                megabytes: megabytesOf(webDocumentCacheSize.bytes),
                copies: webDocumentCacheSize.copies,
              })}
            </p>
          {/if}
          <button onclick={clearWebDocumentCache}
            >{translator.translate('settings.webDocumentCache.clear')}</button
          >
          <p class="description" role="status">{webDocumentCacheMessage}</p>
        </div>
      {/if}
    </section>
  {:else if shownSections.length === 0}
    <p class="no-matches" role="status">{translator.translate('settings.noMatches', { query })}</p>
  {/if}
</Dialog>

<style>
  .search {
    box-sizing: border-box;
    width: 100%;
    margin-bottom: var(--space-2);
    height: 32px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
    background: var(--color-background);
    color: var(--color-text);
    font: inherit;
  }

  .search::placeholder {
    color: var(--color-text-tertiary);
  }

  .search:focus {
    border-color: var(--color-focus);
  }

  h3 {
    margin: var(--space-4) 0 var(--space-2);
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
    font-weight: 600;
  }

  .setting {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0 var(--space-4);
    align-items: center;
    padding: var(--space-2) 0;
    border-bottom: 1px solid var(--color-border);
  }

  .toggle {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    grid-column: 1 / -1;
  }

  .description {
    grid-column: 1 / -1;
    margin: var(--space-1) 0 0;
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
  }

  .setting > button {
    justify-self: start;
    margin-top: var(--space-2);
    height: 32px;
    padding: 0 var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit;
  }

  input[type='number'] {
    inline-size: 8ch;
    height: 32px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit;
  }

  input[type='number']:disabled {
    color: var(--color-text-tertiary);
  }

  .setting > .toggle {
    margin-top: var(--space-2);
  }

  select {
    height: 32px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit;
  }

  option {
    background: var(--color-surface-raised);
    color: var(--color-text);
    font-family: var(--font-ui);
  }

  .setting > button.beside-label {
    margin-top: 0;
  }

  :is(.setting > button, select):hover {
    background: var(--color-surface-hover);
  }

  input[type='checkbox'] {
    accent-color: var(--color-accent);
  }

  .no-matches {
    color: var(--color-text-secondary);
  }

  :is(.search, select, input[type='checkbox'], input[type='number'], .setting > button):focus-visible {
    outline: 2px solid var(--color-focus);
  }
</style>
