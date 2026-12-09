import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ACTIVITY_BAR_STYLES = readFileSync(join(import.meta.dirname, 'ActivityBar.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(ACTIVITY_BAR_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('Activity bar styles', () => {
  it('in a contrast theme the pressed activity bar button is filled with the system highlight', () => {
    const pressedButton = forcedColorsDeclarationsOf("button[aria-pressed='true']");

    expect(pressedButton).toMatch(/forced-color-adjust: none;/);
    expect(pressedButton).toMatch(/background: Highlight;/);
    expect(pressedButton).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the focus ring of the pressed activity bar button uses the system text colour', () => {
    expect(forcedColorsDeclarationsOf("button[aria-pressed='true']:focus-visible")).toMatch(
      /outline-color: CanvasText;/,
    );
  });
});
