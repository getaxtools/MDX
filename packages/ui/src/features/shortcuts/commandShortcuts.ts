import type { MessageKey, Translator } from '@mdx/i18n';
import type { DesktopPlatform, ViewerCommand } from '../viewer/viewerCommands';
import { describeCombination, isModifier, type KeyCombination } from './describeCombination';

export interface CommandShortcut {
  readonly command: ViewerCommand;
  readonly combinations: readonly KeyCombination[];
  readonly actionKey: MessageKey;
}

export type ShortcutKeyEvent = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'isComposing'
>;

export const COMMAND_SHORTCUTS: readonly CommandShortcut[] = [
  { command: { kind: 'newDocument' }, combinations: [['ctrl', 'N']], actionKey: 'menu.file.newDocument' },
  {
    command: { kind: 'openNewWindow' },
    combinations: [['ctrl', 'shift', 'N']],
    actionKey: 'menu.file.newWindow',
  },
  { command: { kind: 'openDocuments' }, combinations: [['ctrl', 'O']], actionKey: 'menu.file.open' },
  { command: { kind: 'saveDocument' }, combinations: [['ctrl', 'S']], actionKey: 'menu.file.save' },
  {
    command: { kind: 'reloadActiveDocument' },
    combinations: [['F5']],
    actionKey: 'menu.file.reload',
  },
  {
    command: { kind: 'saveDocumentAs' },
    combinations: [['ctrl', 'shift', 'S']],
    actionKey: 'menu.file.saveAs',
  },
  {
    command: { kind: 'saveAllDocuments' },
    combinations: [['ctrl', 'alt', 'S']],
    actionKey: 'menu.file.saveAll',
  },
  {
    command: { kind: 'closeActiveTab' },
    combinations: [
      ['ctrl', 'W'],
      ['ctrl', 'F4'],
    ],
    actionKey: 'menu.file.closeTab',
  },
  {
    command: { kind: 'reopenClosedTab' },
    combinations: [['ctrl', 'shift', 'T']],
    actionKey: 'tabs.reopenClosed',
  },
  {
    command: { kind: 'toggleFavourite' },
    combinations: [['ctrl', 'D']],
    actionKey: 'menu.file.toggleFavourite',
  },
  { command: { kind: 'print' }, combinations: [['ctrl', 'P']], actionKey: 'menu.file.print' },
  {
    command: { kind: 'showSettings' },
    combinations: [['ctrl', ',']],
    actionKey: 'menu.file.settings',
  },
  { command: { kind: 'showFind' }, combinations: [['ctrl', 'F']], actionKey: 'menu.edit.find' },
  {
    command: { kind: 'showFolderSearch' },
    combinations: [['ctrl', 'shift', 'F']],
    actionKey: 'menu.edit.findInFolders',
  },
  {
    command: { kind: 'showPasteTable' },
    combinations: [['ctrl', 'alt', 'V']],
    actionKey: 'menu.edit.pasteTable',
  },
  {
    command: { kind: 'zoomIn' },
    combinations: [
      ['ctrl', '+'],
      ['ctrl', '='],
    ],
    actionKey: 'menu.view.zoomIn',
  },
  { command: { kind: 'zoomOut' }, combinations: [['ctrl', '-']], actionKey: 'menu.view.zoomOut' },
  { command: { kind: 'resetZoom' }, combinations: [['ctrl', '0']], actionKey: 'menu.view.resetZoom' },
  {
    command: { kind: 'toggleSourceView' },
    combinations: [['ctrl', 'U']],
    actionKey: 'menu.view.toggleSource',
  },
  {
    command: { kind: 'toggleSidebarView', sidebarView: 'explorer' },
    combinations: [['ctrl', 'shift', 'E']],
    actionKey: 'menu.view.toggleSidebar',
  },
  {
    command: { kind: 'toggleOutline' },
    combinations: [['ctrl', 'shift', 'O']],
    actionKey: 'menu.view.toggleOutline',
  },
  {
    command: { kind: 'nextTab' },
    combinations: [
      ['ctrl', 'Tab'],
      ['ctrl', 'PageDown'],
    ],
    actionKey: 'menu.window.nextTab',
  },
  {
    command: { kind: 'previousTab' },
    combinations: [
      ['ctrl', 'shift', 'Tab'],
      ['ctrl', 'PageUp'],
    ],
    actionKey: 'menu.window.previousTab',
  },
  {
    command: { kind: 'moveActiveTab', step: -1 },
    combinations: [['ctrl', 'shift', 'PageUp']],
    actionKey: 'menu.window.moveTabLeft',
  },
  {
    command: { kind: 'moveActiveTab', step: 1 },
    combinations: [['ctrl', 'shift', 'PageDown']],
    actionKey: 'menu.window.moveTabRight',
  },
  {
    command: { kind: 'toggleToolbar' },
    combinations: [['ctrl', 'F1']],
    actionKey: 'menu.view.toggleToolbar',
  },
  {
    command: { kind: 'toggleEditing' },
    combinations: [['ctrl', 'E']],
    actionKey: 'menu.view.toggleEditing',
  },
  {
    command: { kind: 'toggleEditingMode' },
    combinations: [['ctrl', '/']],
    actionKey: 'menu.view.toggleEditingMode',
  },
  {
    command: { kind: 'togglePreviewBesideEditor' },
    combinations: [['ctrl', '\\']],
    actionKey: 'menu.view.previewBeside',
  },
  {
    command: { kind: 'showCommandPalette' },
    combinations: [['ctrl', 'shift', 'P']],
    actionKey: 'menu.view.commandPalette',
  },
  {
    command: { kind: 'stepFileArcForward' },
    combinations: [['ctrl', 'ArrowDown']],
    actionKey: 'shortcuts.moveBetweenFiles',
  },
  {
    command: { kind: 'stepFileArcBack' },
    combinations: [['ctrl', 'ArrowUp']],
    actionKey: 'shortcuts.moveBetweenFiles',
  },
  { command: { kind: 'goBack' }, combinations: [['alt', 'ArrowLeft']], actionKey: 'menu.view.goBack' },
  { command: { kind: 'goForward' }, combinations: [['alt', 'ArrowRight']], actionKey: 'menu.view.goForward' },
  { command: { kind: 'toggleFullScreen' }, combinations: [['F11']], actionKey: 'menu.view.fullScreen' },
  {
    command: { kind: 'toggleControlWheel' },
    combinations: [['ctrl', 'shift', 'Space']],
    actionKey: 'controlWheel.show',
  },
  {
    command: { kind: 'showWorkspaceSwitcher' },
    combinations: [['ctrl', 'alt', 'W']],
    actionKey: 'workspaces.switch',
  },
  {
    command: { kind: 'lockProtectedNotes' },
    combinations: [['ctrl', 'alt', 'L']],
    actionKey: 'protectedNotes.lock.command',
  },
  {
    command: { kind: 'showKeyboardShortcuts' },
    combinations: [['F1']],
    actionKey: 'menu.help.keyboardShortcuts',
  },
];

const TAB_NUMBER_KEY = /^[1-9]$/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export function commandForShortcut(
  event: ShortcutKeyEvent,
  platform: DesktopPlatform,
  shortcuts: readonly CommandShortcut[] = COMMAND_SHORTCUTS,
): ViewerCommand | undefined {
  if (event.isComposing) return undefined;
  if (isTabNumberShortcut(event, platform))
    return { kind: 'activateTabNumber', numberKey: Number(event.key) };
  return shortcuts.find((shortcut) =>
    shortcut.combinations.some((combination) => matchesCombination(event, combination, platform)),
  )?.command;
}

/** The first key combination for a command, as shown next to menu items. */
export function shortcutLabelFor(
  command: ViewerCommand,
  translator: Translator,
  shortcuts: readonly CommandShortcut[] = COMMAND_SHORTCUTS,
): string | undefined {
  const combination = shortcutFor(command, shortcuts)?.combinations[0];
  return combination ? describeCombination(combination, translator) : undefined;
}

export function shortcutFor(
  command: ViewerCommand,
  shortcuts: readonly CommandShortcut[],
): CommandShortcut | undefined {
  const commandKey = JSON.stringify(command);
  return shortcuts.find((candidate) => JSON.stringify(candidate.command) === commandKey);
}

/** A button tooltip that names the shortcut, such as "Search (Ctrl+Shift+F)". */
export function tooltipWithShortcut(label: string, shortcutLabel: string | undefined): string {
  return shortcutLabel ? `${label} (${shortcutLabel})` : label;
}

function isTabNumberShortcut(event: ShortcutKeyEvent, platform: DesktopPlatform): boolean {
  const isCommandModifierPressed = platform === 'macos' ? event.metaKey : event.ctrlKey;
  return isCommandModifierPressed && !event.shiftKey && !event.altKey && TAB_NUMBER_KEY.test(event.key);
}

function matchesCombination(
  event: ShortcutKeyEvent,
  combination: KeyCombination,
  platform: DesktopPlatform,
): boolean {
  const key = combination.at(-1) ?? '';
  const modifiers = combination.filter(isModifier);
  // macOS keeps Control+Tab for switching tabs, as browsers do.
  const isCommandKeyUsed = platform === 'macos' && key !== 'Tab';
  const isCtrlPressed = isCommandKeyUsed ? event.metaKey : event.ctrlKey;
  const isOtherPlatformModifierPressed = isCommandKeyUsed ? event.ctrlKey : event.metaKey;
  if (isOtherPlatformModifierPressed) return false;
  if (isCtrlPressed !== modifiers.includes('ctrl') || event.altKey !== modifiers.includes('alt'))
    return false;
  if (!isShiftProducedSymbol(key) && event.shiftKey !== modifiers.includes('shift')) return false;
  return pressedKeyName(event.key).toLowerCase() === key.toLowerCase();
}

/** `event.key` is a space character, while combinations name the key `Space`. */
export function pressedKeyName(key: string): string {
  return key === ' ' ? 'Space' : key;
}

/** Symbols such as `+` need Shift on some keyboards but not on others or on the numeric keypad. */
export function isShiftProducedSymbol(key: string): boolean {
  return key.length === 1 && !LETTER_OR_DIGIT.test(key);
}
