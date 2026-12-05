import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PALETTE_STYLES = readFileSync(join(import.meta.dirname, 'CommandPalette.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(PALETTE_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('Command palette styles', () => {
  it('in a contrast theme the chosen row is filled with the system highlight', () => {
    const chosenRow = forcedColorsDeclarationsOf('li.active');

    expect(chosenRow).toMatch(/forced-color-adjust: none;/);
    expect(chosenRow).toMatch(/background: Highlight;/);
    expect(chosenRow).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the matched letters and details of the chosen row use the highlight text', () => {
    expect(forcedColorsDeclarationsOf('li.active mark,\n    li.active .detail')).toMatch(
      /color: HighlightText;/,
    );
  });

  it('in a contrast theme the shortcut on the chosen row is drawn in the highlight colours', () => {
    const chosenShortcut = forcedColorsDeclarationsOf('li.active kbd');

    expect(chosenShortcut).toMatch(/border-color: HighlightText;/);
    expect(chosenShortcut).toMatch(/background: Highlight;/);
    expect(chosenShortcut).toMatch(/box-shadow: none;/);
    expect(chosenShortcut).toMatch(/\n\s*color: HighlightText;/);
  });
});
