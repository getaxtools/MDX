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

// A selector may be styled by more than one rule, so a size is pinned against all of them together.
function declarationsOf(selector: string): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rules = TAB_STRIP_STYLES.matchAll(new RegExp(`(^|,)\\n? *${escaped} \\{([^}]*)\\}`, 'gm'));
  return [...rules].map((rule) => rule[2]).join('');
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

  it('the close button is at least as large as the smallest target a pointer can be asked to hit', () => {
    const closeButton = declarationsOf('.tab-close');

    expect(closeButton).toMatch(/\n\s*width: 24px;/);
    expect(closeButton).toMatch(/\n\s*height: 24px;/);
    // A border or padding would be taken out of that box, leaving the target itself below the minimum.
    expect(closeButton).toMatch(/\n\s*padding: 0;/);
    expect(closeButton).toMatch(/\n\s*border: 0;/);
  });
});
