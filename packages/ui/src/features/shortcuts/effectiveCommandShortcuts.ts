import type { ShortcutOverrides } from '@mdx/core';
import { formRefusalOf } from './checkShortcutChange';
import { COMMAND_SHORTCUTS, type CommandShortcut } from './commandShortcuts';
import type { KeyCombination } from './describeCombination';
import { rebindableIdOf } from './rebindableCommands';

/**
 * The shortcut table with the user's changes; a saved change that could not be typed is ignored. A key
 * the user chose is taken from every other command, also one that got it as a default later.
 */
export function effectiveCommandShortcuts(overrides: ShortcutOverrides): readonly CommandShortcut[] {
  const changed = COMMAND_SHORTCUTS.map((shortcut) => ({
    shortcut,
    chosen: chosenKeys(shortcut, overrides),
  }));
  const taken = new Set(changed.flatMap(({ chosen }) => (chosen ?? []).map(nameOf)));
  return changed.map(({ shortcut, chosen }) => ({
    ...shortcut,
    combinations: chosen ?? shortcut.combinations.filter((combination) => !taken.has(nameOf(combination))),
  }));
}

/** The keys the user gave a command, none when they removed them; undefined to keep the defaults. */
function chosenKeys(
  { command }: CommandShortcut,
  overrides: ShortcutOverrides,
): readonly KeyCombination[] | undefined {
  const id = rebindableIdOf(command);
  const override = id !== undefined && Object.hasOwn(overrides, id) ? overrides[id] : undefined;
  if (override === undefined) return undefined;
  if (override.length === 0) return [];
  return formRefusalOf(override) ? undefined : [override];
}

function nameOf(combination: KeyCombination): string {
  return combination
    .map((key) => key.toLowerCase())
    .sort()
    .join('+');
}
