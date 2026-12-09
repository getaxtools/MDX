import { createTranslator, loadMessages } from '@mdx/i18n';
import { describe, expect, it } from 'vitest';
import shownInEnglish from '../../../../../tests/fixtures/menu-shortcuts.json';
import { commandForMenuItem } from '../viewer/viewerCommands';
import { effectiveCommandShortcuts } from './effectiveCommandShortcuts';
import { menuShortcutTexts } from './menuShortcutTexts';

const english = createTranslator();

describe('menuShortcutTexts', () => {
  it('shows the same shortcut next to every menu item that has one', () => {
    expect(menuShortcutTexts(effectiveCommandShortcuts({}), english)).toEqual(shownInEnglish);
  });

  it('names only menu items the window answers, apart from Exit', () => {
    const itemIds = Object.keys(menuShortcutTexts(effectiveCommandShortcuts({}), english));

    expect(itemIds.filter((itemId) => !commandForMenuItem(itemId))).toEqual(['exit']);
  });

  it('shows the keys the user chose', () => {
    const shortcuts = effectiveCommandShortcuts({ toggleControlWheel: ['ctrl', 'shift', 'J'] });

    expect(menuShortcutTexts(shortcuts, english).toggleControlWheel).toBe('Ctrl+Shift+J');
  });

  it('sends an empty text for a command whose keys the user removed', () => {
    const shortcuts = effectiveCommandShortcuts({ toggleControlWheel: [] });

    expect(menuShortcutTexts(shortcuts, english).toggleControlWheel).toBe('');
  });

  it('names the modifiers in the display language, as the shortcut list does', async () => {
    const translator = createTranslator({ locale: 'de', messages: await loadMessages('de') });

    expect(menuShortcutTexts(effectiveCommandShortcuts({}), translator).saveDocumentAs).toBe(
      'Strg+Umschalt+S',
    );
  });
});

describe('a saved key that could not be shown', () => {
  it.each(['\t', '\u202E', '\u2028'])('leaves only its own menu item without keys: %j', (key) => {
    const shortcuts = effectiveCommandShortcuts({ toggleControlWheel: ['ctrl', key] });

    const texts = menuShortcutTexts(shortcuts, createTranslator());

    expect(texts.toggleControlWheel).toBe('');
    expect(texts.newDocument).toBe('Ctrl+N');
  });
});
