import { LazyModule } from '../lazy-panels/LazyModule';

/** Panels and dialogs the start page does not show, each in a chunk of its own, the largest first. */
export const viewerPanels = {
  settings: new LazyModule(() =>
    import('../settings/SettingsDialog.svelte').then((module) => module.default),
  ),
  commandPalette: new LazyModule(() =>
    import('../command-palette/CommandPalette.svelte').then((module) => module.default),
  ),
  folderSearch: new LazyModule(() =>
    import('../folder-search/FolderSearchPanel.svelte').then((module) => module.default),
  ),
  promptInjection: new LazyModule(() =>
    import('../prompt-injection/PromptInjectionPanel.svelte').then((module) => module.default),
  ),
  pasteTable: new LazyModule(() =>
    import('../table-paste/PasteTableDialog.svelte').then((module) => module.default),
  ),
  keyboardShortcuts: new LazyModule(() =>
    import('../help/KeyboardShortcutsDialog.svelte').then((module) => module.default),
  ),
  about: new LazyModule(() => import('../about/AboutDialog.svelte').then((module) => module.default)),
  outline: new LazyModule(() => import('../outline/OutlinePanel.svelte').then((module) => module.default)),
  openWebAddress: new LazyModule(() =>
    import('../remote-documents/OpenWebAddressDialog.svelte').then((module) => module.default),
  ),
  wordGoal: new LazyModule(() =>
    import('../word-goals/WordGoalDialog.svelte').then((module) => module.default),
  ),
};
