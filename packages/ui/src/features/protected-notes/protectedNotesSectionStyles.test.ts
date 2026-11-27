import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PROTECTED_NOTES_SECTION_STYLES = readFileSync(
  join(import.meta.dirname, 'ProtectedNotesSection.svelte'),
  'utf8',
);

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(PROTECTED_NOTES_SECTION_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('Protected notes section styles', () => {
  it('in a contrast theme the open protected note is filled with the system highlight', () => {
    const openNote = forcedColorsDeclarationsOf(".note[aria-current='page']");

    expect(openNote).toMatch(/forced-color-adjust: none;/);
    expect(openNote).toMatch(/background: Highlight;/);
    expect(openNote).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the focus ring of the open protected note uses the system text colour', () => {
    expect(forcedColorsDeclarationsOf(".note[aria-current='page']:focus-visible")).toMatch(
      /outline-color: CanvasText;/,
    );
  });
});
