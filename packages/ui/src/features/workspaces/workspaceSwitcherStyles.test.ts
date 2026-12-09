import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SWITCHER_STYLES = readFileSync(join(import.meta.dirname, 'WorkspaceSwitcher.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(SWITCHER_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('Workspace switcher styles', () => {
  it('in a contrast theme the chosen workspace is filled with the system highlight', () => {
    const chosenOption = forcedColorsDeclarationsOf('.option.active');

    expect(chosenOption).toMatch(/forced-color-adjust: none;/);
    expect(chosenOption).toMatch(/background: Highlight;/);
    expect(chosenOption).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the matched letters and shown mark of the chosen workspace use the highlight text', () => {
    expect(forcedColorsDeclarationsOf('.option.active mark,\n    .option.active .shown')).toMatch(
      /color: HighlightText;/,
    );
  });
});
