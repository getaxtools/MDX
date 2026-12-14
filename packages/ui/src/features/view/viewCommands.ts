import {
  isProtectedIdleLockMinutes,
  isWebDocumentCacheLimitMegabytes,
  resetPanelWidth,
  resetZoom,
  resizeExplorerSection,
  resizePanel,
  setEditorShare,
  setZoom,
  showSidebarView,
  toggleExplorerSection,
  toggleSidebarView,
  zoomIn,
  zoomOut,
  type AutomaticInjectionCheck,
  type CtrlWheelAction,
  type ExplorerSection,
  type KindSwitcher,
  type LanguagePreference,
  type ProtectedIdleLockMinutes,
  type ReadingWidth,
  type RemoteImagesSetting,
  type ResizablePanel,
  type SidebarView,
  type ThemePreference,
  type Typography,
  type ViewSettings,
  type WheelDock,
} from '@mdx/core';

export type ViewCommand =
  | { readonly kind: 'zoomIn' }
  | { readonly kind: 'zoomOut' }
  | { readonly kind: 'resetZoom' }
  | { readonly kind: 'setZoom'; readonly zoomPercent: number }
  | { readonly kind: 'setTheme'; readonly theme: ThemePreference }
  | { readonly kind: 'setReadingWidth'; readonly readingWidth: ReadingWidth }
  | { readonly kind: 'setTypography'; readonly typography: Typography }
  | { readonly kind: 'setLanguage'; readonly language: LanguagePreference }
  | { readonly kind: 'toggleSidebar' }
  | { readonly kind: 'hideSidebar' }
  | { readonly kind: 'showSidebar' }
  | { readonly kind: 'toggleSidebarView'; readonly sidebarView: SidebarView }
  | { readonly kind: 'toggleOutline' }
  | { readonly kind: 'toggleStatusBar' }
  | { readonly kind: 'toggleToolbar' }
  | { readonly kind: 'toggleBreadcrumbs' }
  | { readonly kind: 'showSidebarView'; readonly sidebarView: SidebarView }
  | { readonly kind: 'toggleExplorerSection'; readonly section: ExplorerSection }
  | { readonly kind: 'resizeExplorerSection'; readonly section: ExplorerSection; readonly heightPx: number }
  | { readonly kind: 'resizePanel'; readonly panel: ResizablePanel; readonly widthPx: number }
  | { readonly kind: 'resetPanelWidth'; readonly panel: ResizablePanel }
  | { readonly kind: 'setEditorShare'; readonly sharePercent: number }
  | { readonly kind: 'setKindSwitcher'; readonly kindSwitcher: KindSwitcher }
  | { readonly kind: 'setWheelDock'; readonly wheelDock: WheelDock }
  | { readonly kind: 'setCtrlWheelAction'; readonly ctrlWheelAction: CtrlWheelAction }
  | { readonly kind: 'setProtectedIdleLockMinutes'; readonly minutes: ProtectedIdleLockMinutes }
  | { readonly kind: 'setWebDocumentCacheLimit'; readonly megabytes: number }
  | { readonly kind: 'setRemoteImages'; readonly remoteImages: RemoteImagesSetting }
  | { readonly kind: 'toggleWheelOpenedAtPointer' }
  | { readonly kind: 'toggleWheelButtonInStatusBar' }
  | { readonly kind: 'toggleSlashMenuInRichText' }
  | { readonly kind: 'toggleSlashMenuInSource' }
  | { readonly kind: 'toggleSpellCheckInRichText' }
  | { readonly kind: 'toggleSpellCheckInSource' }
  | { readonly kind: 'toggleNoteDeletionConfirmation' }
  | { readonly kind: 'toggleNoteLinkUpdateConfirmation' }
  | { readonly kind: 'toggleProtectedContentHiddenFromCapture' }
  | { readonly kind: 'toggleHiddenCharacters' }
  | { readonly kind: 'setAutomaticInjectionCheck'; readonly check: AutomaticInjectionCheck };

type ViewCommandHandlers = {
  readonly [Kind in ViewCommand['kind']]: (
    settings: ViewSettings,
    command: Extract<ViewCommand, { kind: Kind }>,
  ) => ViewSettings;
};

const VIEW_COMMAND_HANDLERS: ViewCommandHandlers = {
  zoomIn: (settings) => zoomIn(settings),
  zoomOut: (settings) => zoomOut(settings),
  resetZoom: (settings) => resetZoom(settings),
  setZoom: (settings, { zoomPercent }) => setZoom(settings, zoomPercent),
  setTheme: (settings, { theme }) => ({ ...settings, theme }),
  setReadingWidth: (settings, { readingWidth }) => ({ ...settings, readingWidth }),
  setTypography: (settings, { typography }) => ({ ...settings, typography }),
  setLanguage: (settings, { language }) => ({ ...settings, language }),
  toggleSidebar: (settings) => toggleSidebarView(settings, 'explorer'),
  hideSidebar: (settings) => ({ ...settings, isSidebarVisible: false }),
  showSidebar: (settings) => ({ ...settings, isSidebarVisible: true }),
  toggleSidebarView: (settings, { sidebarView }) => toggleSidebarView(settings, sidebarView),
  toggleOutline: (settings) => toggleSidebarView(settings, 'outline'),
  toggleStatusBar: (settings) => ({ ...settings, isStatusBarVisible: !settings.isStatusBarVisible }),
  toggleToolbar: (settings) => ({ ...settings, isToolbarVisible: !settings.isToolbarVisible }),
  toggleBreadcrumbs: (settings) => ({ ...settings, isBreadcrumbsVisible: !settings.isBreadcrumbsVisible }),
  showSidebarView: (settings, { sidebarView }) => showSidebarView(settings, sidebarView),
  toggleExplorerSection: (settings, { section }) => toggleExplorerSection(settings, section),
  resizeExplorerSection: (settings, { section, heightPx }) =>
    resizeExplorerSection(settings, section, heightPx),
  resizePanel: (settings, { panel, widthPx }) => resizePanel(settings, panel, widthPx),
  resetPanelWidth: (settings, { panel }) => resetPanelWidth(settings, panel),
  setEditorShare: (settings, { sharePercent }) => setEditorShare(settings, sharePercent),
  setKindSwitcher: (settings, { kindSwitcher }) => ({ ...settings, kindSwitcher }),
  setWheelDock: (settings, { wheelDock }) => ({ ...settings, wheelDock }),
  setCtrlWheelAction: (settings, { ctrlWheelAction }) => ({ ...settings, ctrlWheelAction }),
  setProtectedIdleLockMinutes: (settings, { minutes }) =>
    isProtectedIdleLockMinutes(minutes) ? { ...settings, protectedIdleLockMinutes: minutes } : settings,
  setWebDocumentCacheLimit: (settings, { megabytes }) =>
    isWebDocumentCacheLimitMegabytes(megabytes)
      ? { ...settings, webDocumentCacheLimitMegabytes: megabytes }
      : settings,
  toggleWheelOpenedAtPointer: (settings) => ({
    ...settings,
    isWheelOpenedAtPointer: !settings.isWheelOpenedAtPointer,
  }),
  toggleWheelButtonInStatusBar: (settings) => ({
    ...settings,
    isWheelButtonInStatusBar: !settings.isWheelButtonInStatusBar,
  }),
  toggleSlashMenuInRichText: (settings) => ({
    ...settings,
    isSlashMenuInRichText: !settings.isSlashMenuInRichText,
  }),
  toggleSlashMenuInSource: (settings) => ({
    ...settings,
    isSlashMenuInSource: !settings.isSlashMenuInSource,
  }),
  toggleSpellCheckInRichText: (settings) => ({
    ...settings,
    isSpellCheckedInRichText: !settings.isSpellCheckedInRichText,
  }),
  toggleSpellCheckInSource: (settings) => ({
    ...settings,
    isSpellCheckedInSource: !settings.isSpellCheckedInSource,
  }),
  toggleNoteDeletionConfirmation: (settings) => ({
    ...settings,
    isNoteDeletionConfirmed: !settings.isNoteDeletionConfirmed,
  }),
  toggleNoteLinkUpdateConfirmation: (settings) => ({
    ...settings,
    isNoteLinkUpdateConfirmed: !settings.isNoteLinkUpdateConfirmed,
  }),
  toggleProtectedContentHiddenFromCapture: (settings) => ({
    ...settings,
    isProtectedContentHiddenFromCapture: !settings.isProtectedContentHiddenFromCapture,
  }),
  setAutomaticInjectionCheck: (settings, { check }) => ({ ...settings, automaticInjectionCheck: check }),
  setRemoteImages: (settings, { remoteImages }) => ({ ...settings, remoteImages }),
  toggleHiddenCharacters: (settings) => ({
    ...settings,
    isShowingHiddenCharacters: !settings.isShowingHiddenCharacters,
  }),
};

export function isViewCommand(command: { readonly kind: string }): command is ViewCommand {
  return Object.hasOwn(VIEW_COMMAND_HANDLERS, command.kind);
}

export function applyViewCommand(settings: ViewSettings, command: ViewCommand): ViewSettings {
  const handler = VIEW_COMMAND_HANDLERS[command.kind] as (
    settings: ViewSettings,
    command: ViewCommand,
  ) => ViewSettings;
  return handler(settings, command);
}
