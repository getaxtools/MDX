import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const TAB_STRIP_STYLES = readFileSync(join(import.meta.dirname, 'TabStripView.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(TAB_STRIP_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('tab strip styles', () => {
  it('in a contrast theme the active tab is filled with the system highlight', () => {
    const activeTab = forcedColorsDeclarationsOf('.tab.active');

    expect(activeTab).toMatch(/forced-color-adjust: none;/);
    expect(activeTab).toMatch(/background: Highlight;/);
    expect(activeTab).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the active tab drops its theme separator and accent line', () => {
    const activeTab = forcedColorsDeclarationsOf('.tab.active');

    expect(activeTab).toMatch(/border-color: Highlight;/);
    expect(activeTab).toMatch(/box-shadow: none;/);
  });

  it('in a contrast theme the label, close button and unsaved dot of the active tab take its highlight text colour', () => {
    expect(forcedColorsDeclarationsOf('.tab.active :is(.tab-label, .tab-close, .unsaved-dot)')).toMatch(
      /color: inherit;/,
    );
  });

  it('in a contrast theme the hovered close button of the active tab inverts the highlight colours', () => {
    const hoveredClose = forcedColorsDeclarationsOf('.tab.active .tab-close:hover');

    expect(hoveredClose).toMatch(/background: HighlightText;/);
    expect(hoveredClose).toMatch(/\n\s*color: Highlight;/);
  });

  it('in a contrast theme the focus ring inside the active tab uses the highlight text colour', () => {
    expect(forcedColorsDeclarationsOf('.tab.active button:focus-visible')).toMatch(
      /outline-color: HighlightText;/,
    );
  });
});
