export type ThemePreference =
  'system' | 'light' | 'dark' | 'sepia' | 'solarizedLight' | 'solarizedDark' | 'nord' | 'highContrast';
export type ColorScheme = 'light' | 'dark';
export type ReadingWidth = 'narrow' | 'medium' | 'wide' | 'full';
export type Typography = 'github' | 'book' | 'academic';
export type EditingModeSetting = 'richText' | 'source';
/** A language tag such as `hi` or `pt-BR`, or `system` to follow the language of Windows. */
export type LanguagePreference = 'system' | (string & {});
export type ExplorerSection = 'favourites' | 'folders' | 'protectedNotes' | 'tags' | 'recentFiles';
/** The side bar, whatever view it shows; saved as `explorer` by earlier versions. */
export type ResizablePanel = 'explorer';
export type SidebarView = 'explorer' | 'search' | 'outline' | 'promptInjection';
/** Where workspace kinds can be switched: the control wheel, the kind bar in the activity bar, or both. */
export type KindSwitcher = 'wheel' | 'bar' | 'both';
/** Which documents the prompt injection check reads by itself: agent files, remote copies and spec projects by default. */
export type AutomaticInjectionCheck = 'off' | 'agentContext' | 'allDocuments';
/** The bottom corner the control wheel opens in; the inline end is the right in left-to-right layouts. */
export type WheelDock = 'bottomInlineEnd' | 'bottomInlineStart';
/** What Ctrl with the mouse wheel does over a document: turn the file arc, or zoom as it did before. */
export type CtrlWheelAction = 'moveBetweenFiles' | 'zoom';
/** How long an unlocked protected section waits without input before it locks: whole minutes, or never. */
export type ProtectedIdleLockMinutes = number | 'never';
/** Whether each web document is asked about before its pictures load, or every one of them loads. */
export type RemoteImagesSetting = 'ask' | 'always';

export interface ViewSettings {
  readonly theme: ThemePreference;
  readonly zoomPercent: number;
  readonly readingWidth: ReadingWidth;
  readonly typography: Typography;
  readonly language: LanguagePreference;
  readonly isSidebarVisible: boolean;
  /** What the side bar shows: the Explorer, Find in Folders or the outline of the document. */
  readonly sidebarView: SidebarView;
  readonly isStatusBarVisible: boolean;
  readonly isToolbarVisible: boolean;
  /** Folder, file and current heading above the document. */
  readonly isBreadcrumbsVisible: boolean;
  readonly collapsedExplorerSections: readonly ExplorerSection[];
  /** Heights the user dragged sections to; a section without one takes the height of its content. */
  readonly explorerSectionHeights: Readonly<Partial<Record<ExplorerSection, number>>>;
  /** Widths the user dragged side panels to; a panel without one has its default width. */
  readonly panelWidths: Readonly<Partial<Record<ResizablePanel, number>>>;
  /** While editing, the rendered preview is shown next to the editor and scrolls with it. */
  readonly isPreviewBesideEditor: boolean;
  /** How much of the reading area the editor takes when the preview is beside it. */
  readonly editorSharePercent: number;
  readonly kindSwitcher: KindSwitcher;
  readonly wheelDock: WheelDock;
  /** The control wheel opens where the pointer is instead of in its corner. */
  readonly isWheelOpenedAtPointer: boolean;
  readonly isWheelButtonInStatusBar: boolean;
  /** Rich text shows formatting like the preview, with the Markdown where the caret is; Source shows all of it. */
  readonly editingMode: EditingModeSetting;
  /** A slash at the start of a line or after a space opens the insert menu, per editing mode. */
  readonly isSlashMenuInRichText: boolean;
  readonly isSlashMenuInSource: boolean;
  /** The operating system marks misspelled words in prose, per editing mode. */
  readonly isSpellCheckedInRichText: boolean;
  readonly isSpellCheckedInSource: boolean;
  /** Deleting a note asks first; the note goes to the Notes trash either way. */
  readonly isNoteDeletionConfirmed: boolean;
  /** Renaming or moving a note shows the link changes it needs before making them; Undo works either way. */
  readonly isNoteLinkUpdateConfirmed: boolean;
  /** Invisible, control, direction and variation characters are drawn as labelled markers. */
  readonly isShowingHiddenCharacters: boolean;
  readonly automaticInjectionCheck: AutomaticInjectionCheck;
  readonly ctrlWheelAction: CtrlWheelAction;
  readonly protectedIdleLockMinutes: ProtectedIdleLockMinutes;
  /** While protected content is on screen, screenshots, recordings and screen sharing leave the window out. */
  readonly isProtectedContentHiddenFromCapture: boolean;
  readonly remoteImages: RemoteImagesSetting;
  /** How much the offline copies of web documents may take; at 0 only the copies of open tabs stay. */
  readonly webDocumentCacheLimitMegabytes: number;
}

export const THEME_PREFERENCES: readonly ThemePreference[] = [
  'system',
  'light',
  'dark',
  'sepia',
  'solarizedLight',
  'solarizedDark',
  'nord',
  'highContrast',
];
/** Whether each named theme is built on light or dark colours, which decides code and form colours. */
export const THEME_COLOR_SCHEMES: Readonly<Record<Exclude<ThemePreference, 'system'>, ColorScheme>> = {
  light: 'light',
  dark: 'dark',
  sepia: 'light',
  solarizedLight: 'light',
  solarizedDark: 'dark',
  nord: 'dark',
  highContrast: 'dark',
};
export const READING_WIDTHS: readonly ReadingWidth[] = ['narrow', 'medium', 'wide', 'full'];
export const TYPOGRAPHIES: readonly Typography[] = ['github', 'book', 'academic'];
export const EDITING_MODES: readonly EditingModeSetting[] = ['richText', 'source'];
/** What saved settings from before Rich text existed mean, so upgraded installations keep Source. */
const EDITING_MODE_OF_EARLIER_SETTINGS: EditingModeSetting = 'source';
export const EXPLORER_SECTIONS: readonly ExplorerSection[] = [
  'favourites',
  'folders',
  'protectedNotes',
  'tags',
  'recentFiles',
];
export const MIN_EXPLORER_SECTION_HEIGHT_PX = 48;
export const MAX_EXPLORER_SECTION_HEIGHT_PX = 4000;
export const RESIZABLE_PANELS: readonly ResizablePanel[] = ['explorer'];
export const SIDEBAR_VIEWS: readonly SidebarView[] = ['explorer', 'search', 'outline', 'promptInjection'];
export const AUTOMATIC_INJECTION_CHECKS: readonly AutomaticInjectionCheck[] = [
  'off',
  'agentContext',
  'allDocuments',
];
export const KIND_SWITCHERS: readonly KindSwitcher[] = ['wheel', 'bar', 'both'];
export const WHEEL_DOCKS: readonly WheelDock[] = ['bottomInlineEnd', 'bottomInlineStart'];
export const CTRL_WHEEL_ACTIONS: readonly CtrlWheelAction[] = ['moveBetweenFiles', 'zoom'];
export const REMOTE_IMAGES_SETTINGS: readonly RemoteImagesSetting[] = ['ask', 'always'];
export const DEFAULT_PANEL_WIDTHS_PX: Readonly<Record<ResizablePanel, number>> = {
  explorer: 260,
};
export const MIN_PANEL_WIDTH_PX = 160;
export const MAX_PANEL_WIDTH_PX = 800;
const LANGUAGE_TAG = /^(system|[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2})$/;
export const DEFAULT_EDITOR_SHARE_PERCENT = 50;
export const MIN_EDITOR_SHARE_PERCENT = 20;
export const MAX_EDITOR_SHARE_PERCENT = 80;
/* eslint-disable @typescript-eslint/no-magic-numbers -- this list is the named set of zoom steps */
export const ZOOM_LEVELS_PERCENT: readonly number[] = [
  50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300,
];
/* eslint-enable @typescript-eslint/no-magic-numbers */
export const DEFAULT_ZOOM_PERCENT = 100;
export const MIN_PROTECTED_IDLE_LOCK_MINUTES = 1;
export const MAX_PROTECTED_IDLE_LOCK_MINUTES = 120;
export const DEFAULT_PROTECTED_IDLE_LOCK_MINUTES = 10;
export const MAX_WEB_DOCUMENT_CACHE_LIMIT_MEGABYTES = 1000;
export const DEFAULT_WEB_DOCUMENT_CACHE_LIMIT_MEGABYTES = 100;

export const DEFAULT_VIEW_SETTINGS: ViewSettings = {
  theme: 'system',
  zoomPercent: DEFAULT_ZOOM_PERCENT,
  readingWidth: 'medium',
  typography: 'github',
  language: 'system',
  isSidebarVisible: true,
  sidebarView: 'explorer',
  isStatusBarVisible: true,
  isToolbarVisible: true,
  isBreadcrumbsVisible: true,
  collapsedExplorerSections: [],
  explorerSectionHeights: {},
  panelWidths: {},
  isPreviewBesideEditor: false,
  editorSharePercent: DEFAULT_EDITOR_SHARE_PERCENT,
  kindSwitcher: 'both',
  wheelDock: 'bottomInlineEnd',
  isWheelOpenedAtPointer: false,
  isWheelButtonInStatusBar: false,
  editingMode: 'richText',
  isSlashMenuInRichText: true,
  isSlashMenuInSource: false,
  isSpellCheckedInRichText: true,
  isSpellCheckedInSource: false,
  isNoteDeletionConfirmed: true,
  isNoteLinkUpdateConfirmed: true,
  isShowingHiddenCharacters: false,
  automaticInjectionCheck: 'agentContext',
  ctrlWheelAction: 'moveBetweenFiles',
  protectedIdleLockMinutes: DEFAULT_PROTECTED_IDLE_LOCK_MINUTES,
  isProtectedContentHiddenFromCapture: true,
  remoteImages: 'ask',
  webDocumentCacheLimitMegabytes: DEFAULT_WEB_DOCUMENT_CACHE_LIMIT_MEGABYTES,
};

export const VIEW_SETTING_FIELDS: ReadonlySet<string> = new Set(Object.keys(DEFAULT_VIEW_SETTINGS));

export function zoomIn(settings: ViewSettings): ViewSettings {
  const next = ZOOM_LEVELS_PERCENT.find((level) => level > settings.zoomPercent);
  return next === undefined ? settings : { ...settings, zoomPercent: next };
}

export function zoomOut(settings: ViewSettings): ViewSettings {
  const previous = ZOOM_LEVELS_PERCENT.findLast((level) => level < settings.zoomPercent);
  return previous === undefined ? settings : { ...settings, zoomPercent: previous };
}

export function canZoomIn(zoomPercent: number): boolean {
  return ZOOM_LEVELS_PERCENT.some((level) => level > zoomPercent);
}

export function canZoomOut(zoomPercent: number): boolean {
  return ZOOM_LEVELS_PERCENT.some((level) => level < zoomPercent);
}

/** Sets one of the zoom steps; any other value leaves the zoom as it is. */
export function setZoom(settings: ViewSettings, zoomPercent: number): ViewSettings {
  return ZOOM_LEVELS_PERCENT.includes(zoomPercent) ? { ...settings, zoomPercent } : settings;
}

export function resetZoom(settings: ViewSettings): ViewSettings {
  return { ...settings, zoomPercent: DEFAULT_ZOOM_PERCENT };
}

/** Shows a side bar view, or hides the side bar when that view is already shown. */
export function toggleSidebarView(settings: ViewSettings, sidebarView: SidebarView): ViewSettings {
  return { ...settings, isSidebarVisible: !isSidebarViewShown(settings, sidebarView), sidebarView };
}

export function isSidebarViewShown(settings: ViewSettings, sidebarView: SidebarView): boolean {
  return settings.isSidebarVisible && settings.sidebarView === sidebarView;
}

export function showSidebarView(settings: ViewSettings, sidebarView: SidebarView): ViewSettings {
  return { ...settings, isSidebarVisible: true, sidebarView };
}

export function toggleExplorerSection(settings: ViewSettings, section: ExplorerSection): ViewSettings {
  const isCollapsed = settings.collapsedExplorerSections.includes(section);
  return {
    ...settings,
    collapsedExplorerSections: isCollapsed
      ? settings.collapsedExplorerSections.filter((collapsed) => collapsed !== section)
      : [...settings.collapsedExplorerSections, section],
  };
}

export function resizeExplorerSection(
  settings: ViewSettings,
  section: ExplorerSection,
  heightPx: number,
): ViewSettings {
  return {
    ...settings,
    explorerSectionHeights: { ...settings.explorerSectionHeights, [section]: clampSectionHeight(heightPx) },
  };
}

export function panelWidthOf(settings: ViewSettings, panel: ResizablePanel): number {
  return settings.panelWidths[panel] ?? DEFAULT_PANEL_WIDTHS_PX[panel];
}

export function resizePanel(settings: ViewSettings, panel: ResizablePanel, widthPx: number): ViewSettings {
  return { ...settings, panelWidths: { ...settings.panelWidths, [panel]: clampPanelWidth(widthPx) } };
}

export function resetPanelWidth(settings: ViewSettings, panel: ResizablePanel): ViewSettings {
  const panelWidths = Object.fromEntries(
    Object.entries(settings.panelWidths).filter(([resizedPanel]) => resizedPanel !== panel),
  );
  return { ...settings, panelWidths };
}

export function setEditorShare(settings: ViewSettings, sharePercent: number): ViewSettings {
  return { ...settings, editorSharePercent: clampEditorShare(sharePercent) };
}

/** Shows the Explorer with one of its sections open, such as Folders after opening a folder. */
export function showExplorerSection(settings: ViewSettings, section: ExplorerSection): ViewSettings {
  return {
    ...settings,
    isSidebarVisible: true,
    sidebarView: 'explorer',
    collapsedExplorerSections: settings.collapsedExplorerSections.filter(
      (collapsed) => collapsed !== section,
    ),
  };
}

export function parseViewSettings(saved: unknown): ViewSettings {
  if (typeof saved !== 'object' || saved === null) return DEFAULT_VIEW_SETTINGS;
  const {
    theme,
    zoomPercent,
    readingWidth,
    typography,
    language,
    isSidebarVisible,
    sidebarView,
    isStatusBarVisible,
    isToolbarVisible,
    isBreadcrumbsVisible,
    isPreviewBesideEditor,
    editorSharePercent,
  } = saved as Record<string, unknown>;
  return {
    theme: oneOf(THEME_PREFERENCES, theme, DEFAULT_VIEW_SETTINGS.theme),
    zoomPercent: oneOf(ZOOM_LEVELS_PERCENT, zoomPercent, DEFAULT_ZOOM_PERCENT),
    readingWidth: oneOf(READING_WIDTHS, readingWidth, DEFAULT_VIEW_SETTINGS.readingWidth),
    typography: oneOf(TYPOGRAPHIES, typography, DEFAULT_VIEW_SETTINGS.typography),
    language: typeof language === 'string' && LANGUAGE_TAG.test(language) ? language : 'system',
    isSidebarVisible: booleanOr(isSidebarVisible, true),
    sidebarView: oneOf(SIDEBAR_VIEWS, sidebarView, DEFAULT_VIEW_SETTINGS.sidebarView),
    isStatusBarVisible: booleanOr(isStatusBarVisible, true),
    isToolbarVisible: booleanOr(isToolbarVisible, true),
    isBreadcrumbsVisible: booleanOr(isBreadcrumbsVisible, true),
    ...parseExplorerLayout(saved as Record<string, unknown>),
    isPreviewBesideEditor: isPreviewBesideEditor === true,
    editorSharePercent: parseEditorShare(editorSharePercent),
    ...parseFeatureSettings(saved as Record<string, unknown>),
  };
}

type FeatureSettings = KindSwitcherSettings &
  Pick<
    ViewSettings,
    | 'editingMode'
    | 'isSlashMenuInRichText'
    | 'isSlashMenuInSource'
    | 'isSpellCheckedInRichText'
    | 'isSpellCheckedInSource'
    | 'isNoteDeletionConfirmed'
    | 'isNoteLinkUpdateConfirmed'
    | 'isShowingHiddenCharacters'
    | 'automaticInjectionCheck'
    | 'ctrlWheelAction'
    | 'protectedIdleLockMinutes'
    | 'isProtectedContentHiddenFromCapture'
    | 'remoteImages'
    | 'webDocumentCacheLimitMegabytes'
  >;

/** The settings of the control wheel, editing, notes, the injection check, Ctrl with the wheel, protected notes and web copies. */
function parseFeatureSettings(saved: Record<string, unknown>): FeatureSettings {
  return {
    ...parseKindSwitcherSettings(saved),
    ...parseEditingSettings(saved),
    ...parseNoteQuestionSettings(saved),
    ...parseInjectionCheckSettings(saved),
    ...parseCtrlWheelSetting(saved),
    protectedIdleLockMinutes: parseProtectedIdleLockMinutes(saved.protectedIdleLockMinutes),
    isProtectedContentHiddenFromCapture: saved.isProtectedContentHiddenFromCapture !== false,
    remoteImages: oneOf(REMOTE_IMAGES_SETTINGS, saved.remoteImages, DEFAULT_VIEW_SETTINGS.remoteImages),
    webDocumentCacheLimitMegabytes: isWebDocumentCacheLimitMegabytes(saved.webDocumentCacheLimitMegabytes)
      ? saved.webDocumentCacheLimitMegabytes
      : DEFAULT_WEB_DOCUMENT_CACHE_LIMIT_MEGABYTES,
  };
}

function parseExplorerLayout(
  saved: Record<string, unknown>,
): Pick<ViewSettings, 'collapsedExplorerSections' | 'explorerSectionHeights' | 'panelWidths'> {
  const { collapsedExplorerSections } = saved;
  return {
    collapsedExplorerSections: EXPLORER_SECTIONS.filter(
      (section) => Array.isArray(collapsedExplorerSections) && collapsedExplorerSections.includes(section),
    ),
    explorerSectionHeights: parseSectionHeights(saved.explorerSectionHeights),
    panelWidths: parsePanelWidths(saved.panelWidths),
  };
}

function parseCtrlWheelSetting(saved: Record<string, unknown>): Pick<ViewSettings, 'ctrlWheelAction'> {
  return {
    ctrlWheelAction: oneOf(CTRL_WHEEL_ACTIONS, saved.ctrlWheelAction, DEFAULT_VIEW_SETTINGS.ctrlWheelAction),
  };
}

type KindSwitcherSettings = Pick<
  ViewSettings,
  'kindSwitcher' | 'wheelDock' | 'isWheelOpenedAtPointer' | 'isWheelButtonInStatusBar'
>;

function parseKindSwitcherSettings(saved: Record<string, unknown>): KindSwitcherSettings {
  return {
    kindSwitcher: oneOf(KIND_SWITCHERS, saved.kindSwitcher, DEFAULT_VIEW_SETTINGS.kindSwitcher),
    wheelDock: oneOf(WHEEL_DOCKS, saved.wheelDock, DEFAULT_VIEW_SETTINGS.wheelDock),
    isWheelOpenedAtPointer: saved.isWheelOpenedAtPointer === true,
    isWheelButtonInStatusBar: saved.isWheelButtonInStatusBar === true,
  };
}

function parseNoteQuestionSettings(
  saved: Record<string, unknown>,
): Pick<ViewSettings, 'isNoteDeletionConfirmed' | 'isNoteLinkUpdateConfirmed'> {
  return {
    isNoteDeletionConfirmed: saved.isNoteDeletionConfirmed !== false,
    isNoteLinkUpdateConfirmed: saved.isNoteLinkUpdateConfirmed !== false,
  };
}

function parseInjectionCheckSettings(
  saved: Record<string, unknown>,
): Pick<ViewSettings, 'isShowingHiddenCharacters' | 'automaticInjectionCheck'> {
  return {
    isShowingHiddenCharacters: saved.isShowingHiddenCharacters === true,
    automaticInjectionCheck: oneOf(
      AUTOMATIC_INJECTION_CHECKS,
      saved.automaticInjectionCheck,
      DEFAULT_VIEW_SETTINGS.automaticInjectionCheck,
    ),
  };
}

function parseEditingSettings(
  saved: Record<string, unknown>,
): Pick<
  ViewSettings,
  | 'editingMode'
  | 'isSlashMenuInRichText'
  | 'isSlashMenuInSource'
  | 'isSpellCheckedInRichText'
  | 'isSpellCheckedInSource'
> {
  return {
    editingMode: oneOf(EDITING_MODES, saved.editingMode, EDITING_MODE_OF_EARLIER_SETTINGS),
    isSlashMenuInRichText: saved.isSlashMenuInRichText !== false,
    isSlashMenuInSource: saved.isSlashMenuInSource === true,
    isSpellCheckedInRichText: saved.isSpellCheckedInRichText !== false,
    isSpellCheckedInSource: saved.isSpellCheckedInSource === true,
  };
}

/** Whole minutes from 1 to 120, or never. */
export function isProtectedIdleLockMinutes(value: unknown): value is ProtectedIdleLockMinutes {
  if (value === 'never') return true;
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_PROTECTED_IDLE_LOCK_MINUTES &&
    value <= MAX_PROTECTED_IDLE_LOCK_MINUTES
  );
}

function parseProtectedIdleLockMinutes(saved: unknown): ProtectedIdleLockMinutes {
  return isProtectedIdleLockMinutes(saved) ? saved : DEFAULT_PROTECTED_IDLE_LOCK_MINUTES;
}

/** Whole megabytes from 0 to 1000. */
export function isRemoteImagesSetting(value: unknown): value is RemoteImagesSetting {
  return REMOTE_IMAGES_SETTINGS.some((setting) => setting === value);
}

export function isWebDocumentCacheLimitMegabytes(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_WEB_DOCUMENT_CACHE_LIMIT_MEGABYTES
  );
}

function oneOf<Choice>(choices: readonly Choice[], saved: unknown, fallback: Choice): Choice {
  return choices.find((choice) => choice === saved) ?? fallback;
}

function booleanOr(saved: unknown, fallback: boolean): boolean {
  return typeof saved === 'boolean' ? saved : fallback;
}

function parseEditorShare(saved: unknown): number {
  return typeof saved === 'number' && Number.isFinite(saved)
    ? clampEditorShare(saved)
    : DEFAULT_EDITOR_SHARE_PERCENT;
}

function parsePanelWidths(saved: unknown): Partial<Record<ResizablePanel, number>> {
  if (typeof saved !== 'object' || saved === null) return {};
  const widths = saved as Record<string, unknown>;
  return Object.fromEntries(
    RESIZABLE_PANELS.flatMap((panel) => {
      const width = widths[panel];
      return typeof width === 'number' && Number.isFinite(width) ? [[panel, clampPanelWidth(width)]] : [];
    }),
  );
}

function clampPanelWidth(widthPx: number): number {
  return Math.round(Math.min(Math.max(widthPx, MIN_PANEL_WIDTH_PX), MAX_PANEL_WIDTH_PX));
}

function clampEditorShare(sharePercent: number): number {
  return Math.round(Math.min(Math.max(sharePercent, MIN_EDITOR_SHARE_PERCENT), MAX_EDITOR_SHARE_PERCENT));
}

function parseSectionHeights(saved: unknown): Partial<Record<ExplorerSection, number>> {
  if (typeof saved !== 'object' || saved === null) return {};
  const heights = saved as Record<string, unknown>;
  return Object.fromEntries(
    EXPLORER_SECTIONS.flatMap((section) => {
      const height = heights[section];
      return typeof height === 'number' && Number.isFinite(height)
        ? [[section, clampSectionHeight(height)]]
        : [];
    }),
  );
}

function clampSectionHeight(heightPx: number): number {
  return Math.round(
    Math.min(Math.max(heightPx, MIN_EXPLORER_SECTION_HEIGHT_PX), MAX_EXPLORER_SECTION_HEIGHT_PX),
  );
}
