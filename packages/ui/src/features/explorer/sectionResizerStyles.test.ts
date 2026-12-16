import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SECTION_RESIZER_STYLES = readFileSync(join(import.meta.dirname, 'SectionResizer.svelte'), 'utf8');

function forcedColorsDeclarationsOf(selector: string): string {
  const forcedColorsStyles =
    /@media \(forced-colors: active\) \{([\s\S]*?)\n {2}\}/.exec(SECTION_RESIZER_STYLES)?.[1] ?? '';
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {4}${escaped} \\{([^}]*)\\}`).exec(forcedColorsStyles)?.[1] ?? '';
}

describe('section resizer styles', () => {
  it('in a contrast theme the resizer line uses the system text colour', () => {
    expect(forcedColorsDeclarationsOf('.section-resizer::before')).toMatch(/background: CanvasText;/);
  });

  it('in a contrast theme the hovered, focused or dragged resizer uses the system highlight', () => {
    expect(
      forcedColorsDeclarationsOf('.section-resizer:is(:hover, :focus-visible, .dragging)::before'),
    ).toMatch(/background: Highlight;/);
  });
});
