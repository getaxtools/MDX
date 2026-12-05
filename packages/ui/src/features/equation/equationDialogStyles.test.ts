import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIALOG_STYLES = readFileSync(join(import.meta.dirname, 'EquationDialog.svelte'), 'utf8');

function declarationsOf(selector: string, styles = DIALOG_STYLES, indentation = '  '): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n${indentation}${escaped} \\{([^}]*)\\}`).exec(styles)?.[1] ?? '';
}

function forcedColorsStyles(): string {
  return /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(DIALOG_STYLES)?.[1] ?? '';
}

describe('Equation dialog styles', () => {
  it('the source and the preview sit side by side at 640 px and stacked below it', () => {
    const fields = declarationsOf('.fields');
    const sideBySide =
      /@container \(min-width: 606px\) \{\s*\.fields \{([^}]*)\}/.exec(DIALOG_STYLES)?.[1] ?? '';

    expect(declarationsOf('.equation-dialog')).toMatch(/container-type: inline-size;/);
    expect(fields).toMatch(/display: grid;/);
    expect(fields).toMatch(/grid-template-columns: minmax\(0, 1fr\);/);
    expect(sideBySide).toMatch(/grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);/);
  });

  it('a dialog taller than the window scrolls inside it', () => {
    const dialog = declarationsOf('.equation-dialog');

    expect(dialog).toMatch(/max-height: calc\(100vh - 2 \* var\(--space-2\)\);/);
    expect(dialog).toMatch(/overflow-y: auto;/);
  });

  it('its size includes the padding and border, as its placement measures the outer box', () => {
    expect(declarationsOf('.equation-dialog')).toMatch(/box-sizing: border-box;/);
  });

  it('a pressed choice shows by fill and accent border, its label in the text colour', () => {
    const pressed = declarationsOf(".segments button[aria-pressed='true']");

    expect(pressed).toMatch(/background: var\(--color-surface-selected\);/);
    expect(pressed).toMatch(/border-color: var\(--color-accent\);/);
    expect(pressed).toMatch(/\n\s*color: var\(--color-text\);/);
  });

  it('a pressed choice keeps its fill under the pointer', () => {
    const hoveredAt = DIALOG_STYLES.indexOf('\n  button:hover:not(:disabled) {');
    const pressedAt = DIALOG_STYLES.indexOf("\n  .segments button[aria-pressed='true'] {");

    expect(hoveredAt).toBeGreaterThan(0);
    expect(pressedAt).toBeGreaterThan(hoveredAt);
  });

  it('a pressed choice keeps its label colour under the pointer', () => {
    const hoveredChoice = declarationsOf(".segments button:hover:not(:disabled, [aria-pressed='true'])");

    expect(hoveredChoice).toMatch(/color: var\(--color-text\);/);
    expect(declarationsOf('.segments button:hover:not(:disabled)')).toBe('');
  });

  it('the focus ring of a choice is drawn inside it, so it shows on a highlight fill', () => {
    const focused = declarationsOf('.segments button:focus-visible');
    const focusedPressedInContrastTheme = declarationsOf(
      ".segments button[aria-pressed='true']:focus-visible",
      forcedColorsStyles(),
      '    ',
    );

    expect(focused).toMatch(/outline-offset: -2px;/);
    expect(focusedPressedInContrastTheme).toMatch(/outline-color: HighlightText;/);
  });

  it('in a contrast theme a pressed choice is filled with the system highlight', () => {
    const pressedInContrastTheme = declarationsOf(
      ".segments button[aria-pressed='true'],\n    .segments button[aria-pressed='true']:hover:not(:disabled)",
      forcedColorsStyles(),
      '    ',
    );

    expect(pressedInContrastTheme).toMatch(/forced-color-adjust: none;/);
    expect(pressedInContrastTheme).toMatch(/background: Highlight;/);
    expect(pressedInContrastTheme).toMatch(/color: HighlightText;/);
  });
});
