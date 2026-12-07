import { createTranslator } from '@mdx/i18n';
import { describe, expect, it } from 'vitest';
import { webDocumentTooltip } from './webDocumentTooltip';

const GUIDE_KEY = 'https://docs.example.org/caf%C3%A9.md';

describe('webDocumentTooltip', () => {
  it('names the readable address and the host', () => {
    const location = { canonicalKey: GUIDE_KEY, displayPath: GUIDE_KEY, fileName: 'café.md' };

    expect(webDocumentTooltip(location, createTranslator())).toBe(
      'https://docs.example.org/café.md\nWeb document from docs.example.org',
    );
  });

  it.each([
    ['a byte order mark', '\uFEFF'],
    ['a line separator', '\u2028'],
  ])('takes the address and host from the key of an address given with %s in front', (_, prefix) => {
    const location = { canonicalKey: GUIDE_KEY, displayPath: `${prefix}${GUIDE_KEY}`, fileName: 'café.md' };

    expect(webDocumentTooltip(location, createTranslator())).toBe(
      'https://docs.example.org/café.md\nWeb document from docs.example.org',
    );
  });
});
