import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalWebKey } from './canonicalWebKey';
import { resolveWebLink } from './resolveWebLink';

const DOCUMENT_KEYS = [
  'https://example.org/docs/index.md',
  'https://github.com/o/r/raw/main/README.md',
  'https://dev.azure.com/org/proj/_apis/git/repositories/repo/items?path=/docs/index.md&api-version=7.1',
  'c:\\docs\\index.md',
  '',
];
const PIECES = [
  '-',
  'blob',
  'raw',
  'src',
  'branch',
  'commit',
  '_git',
  '_apis',
  'items',
  'x',
  '?path=',
  '..%2F',
  'https://github.com/o/r/',
  'https://dev.azure.com/o/p/',
  '"',
  '<',
  '`',
  'https://',
  '//',
  'http:',
  'javascript:',
  '../',
  './',
  '/',
  '\\',
  '%2e',
  '%252e',
  '%',
  '@',
  ':',
  '?',
  '#',
  'a.md',
  'b.rs',
  'é',
  ' ',
  '\u202E',
  'example.org',
  '[::1]',
];
const hostileLink = fc.array(fc.constantFrom(...PIECES), { maxLength: 10 }).map((pieces) => pieces.join(''));
const anyLink = fc.oneof(fc.string({ unit: 'binary', maxLength: 60 }), hostileLink, fc.webUrl());
const NUMBER_OF_RUNS = 3000;

describe('resolve web link properties', () => {
  it('never throws on any document key or link', () => {
    fc.assert(
      fc.property(fc.constantFrom(...DOCUMENT_KEYS), anyLink, (documentKey, href) => {
        expect(() => resolveWebLink(documentKey, href)).not.toThrow();
      }),
      { numRuns: NUMBER_OF_RUNS },
    );
  });

  it('only opens https addresses, and web documents under their own canonical key', () => {
    fc.assert(
      fc.property(fc.constantFrom(...DOCUMENT_KEYS), anyLink, (documentKey, href) => {
        const target = resolveWebLink(documentKey, href);
        if (target.kind === 'webDocument') {
          expect(canonicalWebKey(target.key)).toBe(target.key);
          expect(target.key.startsWith('https://')).toBe(true);
        }
        if (target.kind === 'browser') {
          expect(target.address.startsWith('https://')).toBe(true);
          expect(new URL(target.address).href).toBe(target.address);
          expect(target.address).not.toMatch(/["<>`]|[^!-~]/);
        }
      }),
      { numRuns: NUMBER_OF_RUNS },
    );
  });
});
