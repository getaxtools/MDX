import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WORKSPACE_KINDS } from '@mdx/core';
import { describe, expect, it } from 'vitest';
import { contrastRatio, laidOver, rgbOf } from '../../tokens/contrastRatio';
import { APP_THEMES, ThemeTokenSheet, type AppTheme } from '../../tokens/ThemeTokenSheet';
import { KIND_COLOUR_TOKENS, KIND_TEXT_COLOUR_TOKENS } from '../control-wheel/kindPresentation';

const TOKENS = ThemeTokenSheet.parse(
  readFileSync(join(import.meta.dirname, '..', '..', 'tokens', 'tokens.css'), 'utf8'),
);
const MIN_TEXT_CONTRAST = 4.5;
const MIN_GRAPHIC_CONTRAST = 3;
const CARD_SURFACE = '--color-surface-raised';
const OFF_TRACK_OUTLINE = '--color-text-secondary';
const ON_TRACK_KNOB = '--color-accent-text';
const PILL_TEXT = '--color-text';
const PLANNED_STATUS_TEXT = '--color-text-secondary';
const PILL_TINT_OPACITY = 0.06;

interface ColourPair {
  readonly theme: AppTheme;
  readonly foreground: string;
  readonly background: string;
  readonly minimum: number;
}

function ratioOf({ theme, foreground, background }: ColourPair): number {
  return contrastRatio(rgbOf(TOKENS.tokenOf(theme, foreground)), rgbOf(TOKENS.tokenOf(theme, background)));
}

function pairsOnCardsIn(theme: AppTheme): ColourPair[] {
  const kindPairs = WORKSPACE_KINDS.flatMap((kind): ColourPair[] => [
    {
      theme,
      foreground: KIND_TEXT_COLOUR_TOKENS[kind.id],
      background: CARD_SURFACE,
      minimum: MIN_TEXT_CONTRAST,
    },
    {
      theme,
      foreground: KIND_COLOUR_TOKENS[kind.id],
      background: CARD_SURFACE,
      minimum: MIN_GRAPHIC_CONTRAST,
    },
    {
      theme,
      foreground: ON_TRACK_KNOB,
      background: KIND_COLOUR_TOKENS[kind.id],
      minimum: MIN_GRAPHIC_CONTRAST,
    },
  ]);
  return [
    ...kindPairs,
    { theme, foreground: OFF_TRACK_OUTLINE, background: CARD_SURFACE, minimum: MIN_GRAPHIC_CONTRAST },
  ];
}

function pillTextRatioIn(theme: AppTheme): number {
  const text = rgbOf(TOKENS.tokenOf(theme, PILL_TEXT));
  const pill = laidOver(text, PILL_TINT_OPACITY, rgbOf(TOKENS.tokenOf(theme, CARD_SURFACE)));
  return contrastRatio(text, pill);
}

describe('workspace kinds page colours', () => {
  it('kind text colours reach 4.5:1 and switch tracks 3:1 in every theme', () => {
    const shortfalls = APP_THEMES.flatMap(pairsOnCardsIn)
      .map((pair) => ({ ...pair, ratio: ratioOf(pair) }))
      .filter(({ ratio, minimum }) => ratio < minimum);

    expect(shortfalls).toEqual([]);
  });

  it('planned status text reaches 4.5:1 on the card in every theme', () => {
    const shortfalls = APP_THEMES.map((theme) => ({
      theme,
      ratio: ratioOf({
        theme,
        foreground: PLANNED_STATUS_TEXT,
        background: CARD_SURFACE,
        minimum: MIN_TEXT_CONTRAST,
      }),
    })).filter(({ ratio }) => ratio < MIN_TEXT_CONTRAST);

    expect(shortfalls).toEqual([]);
  });

  it('status and shortcut text reach 4.5:1 on their tinted pill in every theme', () => {
    const shortfalls = APP_THEMES.map((theme) => ({ theme, ratio: pillTextRatioIn(theme) })).filter(
      ({ ratio }) => ratio < MIN_TEXT_CONTRAST,
    );

    expect(shortfalls).toEqual([]);
  });

  it('gives the system dark theme the same kind text colours as the dark theme', () => {
    const systemDark = TOKENS.declarationsFor('@media (prefers-color-scheme: dark)', [
      ':root:not([data-color-scheme])',
    ]);

    for (const kind of WORKSPACE_KINDS) {
      const token = KIND_TEXT_COLOUR_TOKENS[kind.id];
      expect(systemDark.get(token), token).toBe(TOKENS.tokenOf('dark', token));
    }
  });

  it('draws kind text in the system text colour in a contrast theme', () => {
    const forcedColours = TOKENS.declarationsFor('@media (forced-colors: active)', [':root']);

    for (const kind of WORKSPACE_KINDS)
      expect(forcedColours.get(KIND_TEXT_COLOUR_TOKENS[kind.id])).toBe('CanvasText');
  });
});
