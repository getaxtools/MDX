import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PAGE_SOURCE = readFileSync(join(import.meta.dirname, 'WorkspaceKindsPage.svelte'), 'utf8');
const PAGE_STYLES = PAGE_SOURCE.slice(PAGE_SOURCE.indexOf('<style>'), PAGE_SOURCE.indexOf('</style>'));
const NO_PREFERENCE = '@media (prefers-reduced-motion: no-preference)';
const FORCED_COLOURS = '@media (forced-colors: active)';

interface CssSegment {
  readonly openBlocks: readonly string[];
  readonly text: string;
}

function segmentsOf(css: string): CssSegment[] {
  const segments: CssSegment[] = [];
  const openBlocks: string[] = [];
  for (const [, text = '', brace] of css.replaceAll(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*)([{}])/g)) {
    if (brace === '{') {
      openBlocks.push(text.trim());
      continue;
    }
    segments.push({ openBlocks: [...openBlocks], text });
    openBlocks.pop();
  }
  return segments;
}

function declarationsOf(text: string): Map<string, string> {
  return new Map(
    text
      .split(';')
      .map((declaration) => declaration.split(':').map((part) => part.trim()))
      .filter((parts): parts is [string, string] => parts.length === 2),
  );
}

function forcedColoursValueOf(selector: string, property: string): string | undefined {
  return segmentsOf(PAGE_STYLES)
    .filter(({ openBlocks }) => openBlocks[0] === FORCED_COLOURS)
    .filter(({ openBlocks }) =>
      openBlocks
        .at(-1)
        ?.split(',')
        .some((part) => part.trim() === selector),
    )
    .map(({ text }) => declarationsOf(text).get(property))
    .find((value) => value !== undefined);
}

describe('Workspace kinds page styles', () => {
  it('reduced motion: the card does not lift and the switch changes without sliding', () => {
    const movingRules = segmentsOf(PAGE_STYLES).filter(({ text }) =>
      /\b(transform|translate|rotate|scale|transition[a-z-]*|animation[a-z-]*)\s*:/.test(text),
    );

    expect(movingRules.length).toBeGreaterThan(0);
    for (const rule of movingRules) {
      expect(rule.openBlocks, rule.text.trim()).toContain(NO_PREFERENCE);
    }
  });

  it('the active card has a thicker border than the others in a contrast theme', () => {
    const cardBorder = forcedColoursValueOf('.card', 'border');
    const activeCardBorderWidth = forcedColoursValueOf('.card.active', 'border-width');

    expect(cardBorder).toBe('1px solid CanvasText');
    expect(Number.parseFloat(activeCardBorderWidth ?? '0')).toBeGreaterThan(
      Number.parseFloat(cardBorder ?? ''),
    );
  });
});
