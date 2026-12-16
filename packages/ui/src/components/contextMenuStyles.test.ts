import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MENU_STYLES = readFileSync(join(import.meta.dirname, 'ContextMenu.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(MENU_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('Context menu styles', () => {
  it('fills only the focused menu item, so an item the pointer rests on is not filled as well', () => {
    expect(MENU_STYLES).not.toMatch(/:hover/);
  });

  it('in a contrast theme the focused menu item is filled with the system highlight', () => {
    const focusedItem = forcedColorsDeclarationsOf('button:focus:not(:disabled)');

    expect(focusedItem).toMatch(/forced-color-adjust: none;/);
    expect(focusedItem).toMatch(/background: Highlight;/);
    expect(focusedItem).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the shortcut of the focused menu item uses the highlight text', () => {
    expect(forcedColorsDeclarationsOf('button:focus:not(:disabled) .shortcut')).toMatch(
      /color: HighlightText;/,
    );
  });

  it('in a contrast theme the menu separator uses the system text colour', () => {
    expect(forcedColorsDeclarationsOf('.separator')).toMatch(/background: CanvasText;/);
  });
});
