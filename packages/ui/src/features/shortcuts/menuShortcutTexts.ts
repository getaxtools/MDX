import type { MessageKey, Translator } from '@mdx/i18n';
import { SHORTCUTS_HANDLED_IN_PLACE } from '../help/keyboardShortcuts';
import { COMMANDS_BY_MENU_ITEM, type ViewerCommand } from '../viewer/viewerCommands';
import { shortcutFor, type CommandShortcut } from './commandShortcuts';
import { describeCombination, type KeyCombination } from './describeCombination';

/** Menu items whose keys the shortcut table lists under another command than the item runs. */
const SHORTCUT_COMMANDS_BY_MENU_ITEM: Readonly<Record<string, ViewerCommand>> = {
  toggleSidebar: { kind: 'toggleSidebarView', sidebarView: 'explorer' },
};

/** Menu items whose keys the editor, the page or Windows handles, found by the action they name. */
const MENU_ITEMS_HANDLED_IN_PLACE: Readonly<Record<string, MessageKey>> = {
  exit: 'menu.file.exit',
  undo: 'menu.edit.undo',
  redo: 'menu.edit.redo',
  pastePlainText: 'menu.edit.pastePlainText',
  showReplace: 'menu.edit.replace',
  goToLine: 'menu.edit.goToLine',
};

/** Windows menus name these keys in words, where the app's own lists use arrows and full names. */
const MENU_KEY_NAMES: ReadonlyMap<string, string> = new Map([
  ['ArrowLeft', 'Left'],
  ['ArrowRight', 'Right'],
  ['ArrowUp', 'Up'],
  ['ArrowDown', 'Down'],
  ['PageUp', 'PgUp'],
  ['PageDown', 'PgDn'],
]);

/** The keys to show next to native menu items, by item id; an empty text means the command has none. */
export function menuShortcutTexts(
  commandShortcuts: readonly CommandShortcut[],
  translator: Translator,
): Readonly<Record<string, string>> {
  const commands = { ...COMMANDS_BY_MENU_ITEM, ...SHORTCUT_COMMANDS_BY_MENU_ITEM };
  const fromTable = Object.entries(commands).flatMap(([itemId, command]) => {
    const shortcut = shortcutFor(command, commandShortcuts);
    return shortcut ? [[itemId, menuText(shortcut.combinations[0], translator)] as const] : [];
  });
  const inPlace = Object.entries(MENU_ITEMS_HANDLED_IN_PLACE).map(([itemId, actionKey]) => {
    const shortcut = SHORTCUTS_HANDLED_IN_PLACE.find((candidate) => candidate.actionKey === actionKey);
    return [itemId, menuText(shortcut?.combinations[0], translator)] as const;
  });
  return Object.fromEntries([...fromTable, ...inPlace]);
}

/** Characters that would break, hide or reorder what stands beside a menu item, which the app refuses. */
const SPOILS_A_MENU_LABEL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

function menuText(combination: KeyCombination | undefined, translator: Translator): string {
  // One refused text would take every item's keys with it, so such a saved key shows none.
  if (!combination || combination.some((key) => SPOILS_A_MENU_LABEL.test(key))) return '';
  return describeCombination(
    combination.map((key) => MENU_KEY_NAMES.get(key) ?? key),
    translator,
  );
}
