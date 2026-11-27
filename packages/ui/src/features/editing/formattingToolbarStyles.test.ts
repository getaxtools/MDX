import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const TOOLBAR_STYLES = readFileSync(join(import.meta.dirname, 'FormattingToolbar.svelte'), 'utf8');
const PRINT_STYLES = readFileSync(join(import.meta.dirname, '..', '..', 'tokens', 'print.css'), 'utf8');

function declarationsOf(selector: string, styles = TOOLBAR_STYLES, indentation = '  '): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n${indentation}${escaped} \\{([^}]*)\\}`).exec(styles)?.[1] ?? '';
}

function selectorsHiddenWhenPrinted(): string[] {
  const hiddenRule = /([^{}]+)\{\s*display: none !important;\s*\}/.exec(PRINT_STYLES)?.[1] ?? '';
  return hiddenRule.split(',').map((selector) => selector.trim());
}

function forcedColorsStyles(): string {
  return /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(TOOLBAR_STYLES)?.[1] ?? '';
}

describe('Formatting toolbar styles', () => {
  it('draws its groups as islands with 32 px buttons and nested corners', () => {
    const island = declarationsOf('.island');
    const button = declarationsOf('button');

    expect(island).toMatch(/border-radius: var\(--island-radius\);/);
    expect(island).toMatch(/padding: var\(--island-padding\);/);
    expect(island).toMatch(/border: 1px solid var\(--color-border\);/);
    expect(button).toMatch(/border-radius: var\(--island-button-radius\);/);
    expect(button).toMatch(/width: var\(--island-button-size\);/);
    expect(button).toMatch(/height: var\(--island-button-size\);/);
  });

  it('the toolbox row is set off from the document below it', () => {
    expect(declarationsOf('.formatting-toolbar')).toMatch(
      /border-block-end: 1px solid var\(--color-border\);/,
    );
  });

  it('printed pages leave out the toolbox row', () => {
    expect(selectorsHiddenWhenPrinted()).toContain('.formatting-toolbar');
  });

  it('pressed state shows by fill and aria-pressed', () => {
    const pressed = declarationsOf("button[aria-pressed='true']");

    expect(pressed).toMatch(/background: var\(--color-surface-selected\);/);
    expect(pressed).toMatch(/border-color: var\(--color-accent\);/);
  });

  it('pressed bold in a contrast theme shows a system highlight fill and border', () => {
    const pressedInContrastTheme = declarationsOf(
      "button[aria-pressed='true'],\n    button[aria-pressed='true']:hover",
      forcedColorsStyles(),
      '    ',
    );
    const focused = declarationsOf("button[aria-pressed='true']:focus-visible", forcedColorsStyles(), '    ');

    expect(pressedInContrastTheme).toMatch(/forced-color-adjust: none;/);
    expect(pressedInContrastTheme).toMatch(/border-color: Highlight;/);
    expect(pressedInContrastTheme).toMatch(/background: Highlight;/);
    expect(pressedInContrastTheme).toMatch(/color: HighlightText;/);
    expect(focused).toMatch(/outline-color: HighlightText;/);
  });
});
