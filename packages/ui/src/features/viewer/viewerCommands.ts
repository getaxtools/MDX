import { READING_WIDTHS, THEME_PREFERENCES, TYPOGRAPHIES, EDITING_MODES } from '@mdx/core';
import { DETECT_ENCODING_ITEM, isReopenEncoding } from '../encodings/reopenEncodings';
import type { SampleCommand } from '../samples/sampleCommands';
import type { ExportFormat, TextSearchOptions } from '@mdx/platform';
import type { WorkspaceKindCommand } from '../control-wheel/workspaceKindCommands';
import type { EditingCommand } from '../editing/editingCommands';
import type { ExplorerActionCommand, RemoveExplorerFolderCommand } from '../explorer/explorerCommands';
import type { FavouriteCommand, FavouritesFileCommand } from '../favourites/favouriteCommands';
import type { FileArcCommand } from '../file-arc/fileArcCommands';
import type { PathCommand } from '../file-paths/pathCommands';
import type { FolderTreeCommand } from '../folder-tree/folderTreeCommands';
import type { NavigationCommand } from '../navigation/DocumentNavigation';
import type { LocateRecentFileCommand, RecentFileCommand } from '../recent-files/recentFileCommands';
import type { ShortcutOverrideCommand } from '../shortcuts/shortcutOverrideCommands';
import type { SnippetCommand } from '../snippets/snippetCommands';
import type { TabCommand } from '../tabs/tabCommands';
import type { WorkspaceCommand } from '../workspaces/workspaceCommands';
import type { NotesLocationCommand } from '../notes-location/notesLocationCommands';
import type { NotesMoveCommand } from '../notes-location/notesMoveCommands';
import type { NotesCommand } from '../notes/notesCommands';
import type { NotesLinkCommand } from '../notes/NotesIndexActions';
import type { PropertyCommand } from '../document-view/propertyCommands';
import type { SpecViewerCommand } from '../spec-viewer/specViewerCommands';
import type { ViewCommand } from '../view/viewCommands';
import type { InjectionCheckCommand } from '../prompt-injection/injectionCheckCommands';
import type { ProtectedNotesCommand } from '../protected-notes/protectedNotesCommands';
import type { WebDocumentCommand } from '../remote-documents/webAddressCommands';

export type ViewerCommand =
  | TabCommand
  | ViewCommand
  | FavouriteCommand
  | FavouritesFileCommand
  | FolderTreeCommand
  | EditingCommand
  | SampleCommand
  | ExplorerActionCommand
  | RemoveExplorerFolderCommand
  | RecentFileCommand
  | LocateRecentFileCommand
  | PathCommand
  | NavigationCommand
  | WorkspaceKindCommand
  | ShortcutOverrideCommand
  | SnippetCommand
  | WorkspaceCommand
  | NotesLocationCommand
  | NotesMoveCommand
  | NotesCommand
  | NotesLinkCommand
  | ProtectedNotesCommand
  | PropertyCommand
  | SpecViewerCommand
  | InjectionCheckCommand
  | FileArcCommand
  | WebDocumentCommand
  | { readonly kind: 'toggleFullScreen' }
  | { readonly kind: 'openLanguageSettings' }
  | { readonly kind: 'openNewWindow' }
  | { readonly kind: 'toggleControlWheel' }
  | { readonly kind: 'showWorkspaceKindSettings' }
  | { readonly kind: 'showWorkspaceKindsPage' }
  | { readonly kind: 'closeWorkspaceKindsPage' }
  | { readonly kind: 'showWordGoal' }
  | { readonly kind: 'setWordGoal'; readonly goal: number }
  | { readonly kind: 'clearWordGoal' }
  | { readonly kind: 'openDocuments' }
  | { readonly kind: 'openRecentFileAt'; readonly index: number }
  | { readonly kind: 'saveDocument' }
  | { readonly kind: 'saveDocumentAs' }
  | { readonly kind: 'saveAllDocuments' }
  | { readonly kind: 'toggleFavourite' }
  | { readonly kind: 'showAbout' }
  | { readonly kind: 'showSettings' }
  | { readonly kind: 'confirmClearAllData' }
  | { readonly kind: 'clearAllData' }
  | { readonly kind: 'confirmProtectedCopy' }
  | { readonly kind: 'showFind' }
  | { readonly kind: 'showFolderSearch' }
  | {
      readonly kind: 'openSearchMatch';
      readonly path: string;
      readonly query: string;
      readonly options: TextSearchOptions;
    }
  | { readonly kind: 'copyAsHtml' }
  | { readonly kind: 'copyHtml'; readonly html: string }
  | { readonly kind: 'exportDocument'; readonly format: ExportFormat }
  | { readonly kind: 'saveExport'; readonly format: ExportFormat; readonly contents: string }
  | { readonly kind: 'showPasteTable' }
  | { readonly kind: 'print' }
  | { readonly kind: 'showKeyboardShortcuts' }
  | { readonly kind: 'showCommandPalette' }
  | { readonly kind: 'openFolder' }
  | { readonly kind: 'showOpenWebAddress' }
  | { readonly kind: 'openWebAddress'; readonly address: string }
  | { readonly kind: 'cancelWebAddressOpen' }
  | { readonly kind: 'confirmWebAddress'; readonly address: string }
  | { readonly kind: 'declineWebAddress'; readonly address: string }
  | { readonly kind: 'toggleSourceView' }
  | { readonly kind: 'reopenWithEncoding'; readonly encoding?: string };

export type DesktopPlatform = 'windows' | 'macos' | 'linux';

export const COMMANDS_BY_MENU_ITEM: Readonly<Record<string, ViewerCommand>> = {
  openDocuments: { kind: 'openDocuments' },
  openFolder: { kind: 'openFolder' },
  showOpenWebAddress: { kind: 'showOpenWebAddress' },
  reopenClosedTab: { kind: 'reopenClosedTab' },
  clearUnpinnedRecentFiles: { kind: 'clearUnpinnedRecentFiles' },
  saveDocument: { kind: 'saveDocument' },
  saveDocumentAs: { kind: 'saveDocumentAs' },
  saveAllDocuments: { kind: 'saveAllDocuments' },
  toggleFavourite: { kind: 'toggleFavourite' },
  exportFavourites: { kind: 'exportFavourites' },
  importFavourites: { kind: 'importFavourites' },
  closeActiveTab: { kind: 'closeActiveTab' },
  print: { kind: 'print' },
  showFind: { kind: 'showFind' },
  showFolderSearch: { kind: 'showFolderSearch' },
  copyAsHtml: { kind: 'copyAsHtml' },
  exportAsHtml: { kind: 'exportDocument', format: 'html' },
  exportAsPlainText: { kind: 'exportDocument', format: 'plainText' },
  showPasteTable: { kind: 'showPasteTable' },
  zoomIn: { kind: 'zoomIn' },
  zoomOut: { kind: 'zoomOut' },
  resetZoom: { kind: 'resetZoom' },
  toggleSourceView: { kind: 'toggleSourceView' },
  toggleSidebar: { kind: 'toggleSidebar' },
  toggleOutline: { kind: 'toggleOutline' },
  toggleStatusBar: { kind: 'toggleStatusBar' },
  toggleToolbar: { kind: 'toggleToolbar' },
  nextTab: { kind: 'nextTab' },
  previousTab: { kind: 'previousTab' },
  moveTabLeft: { kind: 'moveActiveTab', step: -1 },
  moveTabRight: { kind: 'moveActiveTab', step: 1 },
  togglePinActiveTab: { kind: 'togglePinActiveTab' },
  closeInactiveTabs: { kind: 'closeInactiveTabs' },
  closeTabsRightOfActive: { kind: 'closeTabsRightOfActive' },
  showKeyboardShortcuts: { kind: 'showKeyboardShortcuts' },
  showCommandPalette: { kind: 'showCommandPalette' },
  toggleEditing: { kind: 'toggleEditing' },
  toggleEditingMode: { kind: 'toggleEditingMode' },
  togglePreviewBesideEditor: { kind: 'togglePreviewBesideEditor' },
  newDocument: { kind: 'newDocument' },
  goBack: { kind: 'goBack' },
  goForward: { kind: 'goForward' },
  toggleFullScreen: { kind: 'toggleFullScreen' },
  openNewWindow: { kind: 'openNewWindow' },
  toggleControlWheel: { kind: 'toggleControlWheel' },
  revertDocument: { kind: 'revertDocument' },
  reloadActiveDocument: { kind: 'reloadActiveDocument' },
  undo: { kind: 'runEditorCommand', command: 'undo' },
  redo: { kind: 'runEditorCommand', command: 'redo' },
  showReplace: { kind: 'runEditorCommand', command: 'replace' },
  goToLine: { kind: 'runEditorCommand', command: 'goToLine' },
  insertEquation: { kind: 'runEditorCommand', command: 'insertEquation' },
  pastePlainText: { kind: 'pastePlainText' },
  showAbout: { kind: 'showAbout' },
  'openSample.markdownBasics': { kind: 'openSample', sample: 'markdownBasics' },
  'openSample.extendedSyntax': { kind: 'openSample', sample: 'extendedSyntax' },
  'openSample.math': { kind: 'openSample', sample: 'math' },
  'openStyleSample.github': { kind: 'openStyleSample', typography: 'github' },
  'openStyleSample.book': { kind: 'openStyleSample', typography: 'book' },
  'openStyleSample.academic': { kind: 'openStyleSample', typography: 'academic' },
  showSettings: { kind: 'showSettings' },
  showNewWorkspace: { kind: 'showNewWorkspace' },
  showWorkspaceSwitcher: { kind: 'showWorkspaceSwitcher' },
  openWorkspaceFile: { kind: 'openWorkspaceFile' },
  exportWorkspace: { kind: 'exportWorkspace' },
  showRenameWorkspace: { kind: 'showRenameWorkspace' },
  confirmDeleteWorkspace: { kind: 'confirmDeleteWorkspace' },
  checkForPromptInjection: { kind: 'checkForPromptInjection' },
  toggleHiddenCharacters: { kind: 'toggleHiddenCharacters' },
};

const RECENT_FILE_MENU_ITEM = /^openRecent\.(\d{1,2})$/;
const REOPEN_WITH_ENCODING_PREFIX = 'reopenWithEncoding.';
const OPEN_RECENT_WORKSPACE_PREFIX = 'openRecentWorkspace.';

export function commandForMenuItem(menuItemId: string): ViewerCommand | undefined {
  const theme = THEME_PREFERENCES.find((preference) => menuItemId === `theme.${preference}`);
  if (theme) return { kind: 'setTheme', theme };
  const readingWidth = READING_WIDTHS.find((width) => menuItemId === `readingWidth.${width}`);
  if (readingWidth) return { kind: 'setReadingWidth', readingWidth };
  const typography = TYPOGRAPHIES.find((preset) => menuItemId === `typography.${preset}`);
  if (typography) return { kind: 'setTypography', typography };
  const editingMode = EDITING_MODES.find((mode) => menuItemId === `editingMode.${mode}`);
  if (editingMode) return { kind: 'setEditingMode', editingMode };
  if (menuItemId.startsWith(REOPEN_WITH_ENCODING_PREFIX)) {
    return reopenCommandFor(menuItemId.slice(REOPEN_WITH_ENCODING_PREFIX.length));
  }
  if (menuItemId.startsWith(OPEN_RECENT_WORKSPACE_PREFIX))
    return { kind: 'switchWorkspace', workspaceId: menuItemId.slice(OPEN_RECENT_WORKSPACE_PREFIX.length) };
  const recentFileIndex = RECENT_FILE_MENU_ITEM.exec(menuItemId)?.[1];
  if (recentFileIndex !== undefined) return { kind: 'openRecentFileAt', index: Number(recentFileIndex) };
  return Object.hasOwn(COMMANDS_BY_MENU_ITEM, menuItemId) ? COMMANDS_BY_MENU_ITEM[menuItemId] : undefined;
}

function reopenCommandFor(encoding: string): ViewerCommand | undefined {
  if (encoding === DETECT_ENCODING_ITEM) return { kind: 'reopenWithEncoding' };
  return isReopenEncoding(encoding) ? { kind: 'reopenWithEncoding', encoding } : undefined;
}
