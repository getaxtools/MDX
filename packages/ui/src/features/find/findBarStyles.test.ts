import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const FIND_BAR_STYLES = readFileSync(join(import.meta.dirname, 'FindBar.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(FIND_BAR_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('Find bar styles', () => {
  it('in a contrast theme a pressed find option is filled with the system highlight', () => {
    const pressedOption = forcedColorsDeclarationsOf(
      ".option[aria-pressed='true'],\n    .option[aria-pressed='true']:hover",
    );

    expect(pressedOption).toMatch(/forced-color-adjust: none;/);
    expect(pressedOption).toMatch(/background: Highlight;/);
    expect(pressedOption).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the focus ring of a pressed find option uses the system text colour', () => {
    expect(forcedColorsDeclarationsOf(".option[aria-pressed='true']:focus-visible")).toMatch(
      /outline-color: CanvasText;/,
    );
  });
});
