import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const UI_SOURCE_FOLDER = join(import.meta.dirname, '..');
const STATE_FILLS = [
  { state: 'on hover', selector: 'button.primary:hover:not(:disabled)', fill: '--color-accent-hover' },
  { state: 'when pressed', selector: 'button.primary:active:not(:disabled)', fill: '--color-accent-pressed' },
];

function componentsStylingPrimaryButtons(): readonly { readonly name: string; readonly styles: string }[] {
  return readdirSync(UI_SOURCE_FOLDER, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.svelte'))
    .map((path) => ({
      name: path.replaceAll('\\', '/'),
      styles: readFileSync(join(UI_SOURCE_FOLDER, path), 'utf8'),
    }))
    .filter(({ styles }) => styles.includes('button.primary {'));
}

function declarationsOf(styles: string, selector: string): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n {2}${escaped} \\{([^}]*)\\}`).exec(styles)?.[1] ?? '';
}

describe('primary button styles', () => {
  it('every component that styles a primary button fills it with the accent hover and pressed colours', () => {
    const components = componentsStylingPrimaryButtons();

    const missingFills = components.flatMap(({ name, styles }) =>
      STATE_FILLS.filter(
        ({ selector, fill }) => !declarationsOf(styles, selector).includes(`background: var(${fill});`),
      ).map(({ state }) => `${name} ${state}`),
    );

    expect(components.length).toBeGreaterThan(0);
    expect(missingFills).toEqual([]);
  });
});
