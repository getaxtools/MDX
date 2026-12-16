import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const EXPLORER_SIDEBAR_STYLES = readFileSync(join(import.meta.dirname, 'ExplorerSidebar.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(EXPLORER_SIDEBAR_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('Explorer sidebar styles', () => {
  it('in a contrast theme the selected tree item is filled with the system highlight', () => {
    const selectedItem = forcedColorsDeclarationsOf(".sidebar :global(li > [role='treeitem'].selected)");

    expect(selectedItem).toMatch(/forced-color-adjust: none;/);
    expect(selectedItem).toMatch(/background: Highlight;/);
    expect(selectedItem).toMatch(/\n\s*color: HighlightText;/);
  });

  it('in a contrast theme the icon and details of the selected tree item take its highlight text colour', () => {
    expect(forcedColorsDeclarationsOf(".sidebar :global(li > [role='treeitem'].selected *)")).toMatch(
      /color: inherit;/,
    );
  });

  it('in a contrast theme the mark inside a severity icon of the selected tree item is cut out in the system highlight', () => {
    expect(
      forcedColorsDeclarationsOf(".sidebar :global(li > [role='treeitem'].selected .severity-icon .mark)"),
    ).toMatch(/stroke: Highlight;/);
  });

  it('in a contrast theme the drop indicator on the selected tree item uses the highlight text colour', () => {
    expect(
      forcedColorsDeclarationsOf(".sidebar :global(li > [role='treeitem'].selected.drop-target)"),
    ).toMatch(/outline-color: HighlightText;/);
  });

  it('in a contrast theme the focus ring of the selected tree item uses the system text colour', () => {
    expect(
      forcedColorsDeclarationsOf(".sidebar :global(li > [role='treeitem'].selected:focus-visible)"),
    ).toMatch(/outline-color: CanvasText;/);
  });

  it('in a contrast theme the line between sections uses the system text colour', () => {
    expect(forcedColorsDeclarationsOf('.section-divider')).toMatch(/background: CanvasText;/);
  });
});
