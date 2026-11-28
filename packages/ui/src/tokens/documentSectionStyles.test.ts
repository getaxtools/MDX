import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DOCUMENT_STYLES = readFileSync(join(import.meta.dirname, 'document.css'), 'utf8').replaceAll(
  '\r\n',
  '\n',
);
const PHYSICAL_PROPERTY = /^\s*(top|bottom|left|right|width|height|margin-(?:top|bottom|left|right)):/m;

function declarationsOf(selector: string): string {
  const start = DOCUMENT_STYLES.indexOf(`\n${selector} {\n`);
  if (start === -1) throw new Error(`No rule for ${selector}`);
  return DOCUMENT_STYLES.slice(start, DOCUMENT_STYLES.indexOf('\n}', start));
}

describe('document section styles', () => {
  it('the headings a placeholder keeps sit at its start in either text direction', () => {
    const declarations = declarationsOf('.document-section-headings');

    expect(declarations).not.toMatch(PHYSICAL_PROPERTY);
    expect(declarations).toContain('inset-block-start: 0;');
    expect(declarations).toContain('inset-inline-start: 0;');
  });
});
