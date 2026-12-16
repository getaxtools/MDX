import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PANEL_STYLES = readFileSync(join(import.meta.dirname, 'PromptInjectionPanel.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(PANEL_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('Prompt injection panel styles', () => {
  it('in a contrast theme the pressed hidden characters toggle is filled with the system highlight', () => {
    const pressedToggle = forcedColorsDeclarationsOf(
      ".hidden-characters[aria-pressed='true'],\n    .hidden-characters[aria-pressed='true']:hover",
    );

    expect(pressedToggle).toMatch(/forced-color-adjust: none;/);
    expect(pressedToggle).toMatch(/border-color: Highlight;/);
    expect(pressedToggle).toMatch(/background: Highlight;/);
    expect(pressedToggle).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the focus ring of the pressed toggle uses the system text colour', () => {
    expect(forcedColorsDeclarationsOf(".hidden-characters[aria-pressed='true']:focus-visible")).toMatch(
      /outline-color: CanvasText;/,
    );
  });
});
