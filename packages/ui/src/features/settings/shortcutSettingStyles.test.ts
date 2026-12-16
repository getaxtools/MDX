import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SHORTCUT_SETTING_STYLES = readFileSync(join(import.meta.dirname, 'ShortcutSetting.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(SHORTCUT_SETTING_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('Shortcut setting styles', () => {
  it('in a contrast theme the change button is filled with the system highlight while it records keys', () => {
    const recordingButton = forcedColorsDeclarationsOf("button[aria-pressed='true']");

    expect(recordingButton).toMatch(/forced-color-adjust: none;/);
    expect(recordingButton).toMatch(/border-color: Highlight;/);
    expect(recordingButton).toMatch(/background: Highlight;/);
    expect(recordingButton).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the focus ring of the recording change button uses the system text colour', () => {
    expect(forcedColorsDeclarationsOf("button[aria-pressed='true']:focus-visible")).toMatch(
      /outline-color: CanvasText;/,
    );
  });
});
