import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseWebAddress } from './parseWebAddress';

const HOSTILE_PIECES = [
  'https://',
  'HTTPS://',
  'http://',
  'example.org',
  'EXAMPLE.org.',
  '@',
  ':',
  '443',
  '%2e',
  '%252e',
  '%',
  '/',
  '\\',
  '..',
  '.',
  '?',
  '#',
  '[::1]',
  'é',
  '\u202E',
  '\u0000',
  ' ',
  'xn--',
  '=',
];
const hostileText = fc
  .array(fc.constantFrom(...HOSTILE_PIECES), { maxLength: 12 })
  .map((pieces) => pieces.join(''));
const anyText = fc.oneof(fc.string({ unit: 'binary', maxLength: 80 }), hostileText, fc.webUrl());
const NUMBER_OF_RUNS = 2000;

describe('parse web address properties', () => {
  it('never throws on any text', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        expect(() => parseWebAddress(text)).not.toThrow();
      }),
      { numRuns: NUMBER_OF_RUNS },
    );
  });

  it('only ever gives an https address with a plain ASCII host', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const result = parseWebAddress(text);
        if (!result.ok) return;
        expect(result.address.href.startsWith('https://')).toBe(true);
        expect(result.address.href).not.toContain('#');
        expect(result.address.hostname).toMatch(/^[a-z0-9.-]+$/);
        expect(new URL(result.address.href).protocol).toBe('https:');
      }),
      { numRuns: NUMBER_OF_RUNS },
    );
  });

  it('gives the same address when its own result is parsed again', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const first = parseWebAddress(text);
        if (!first.ok) return;
        expect(parseWebAddress(first.address.href)).toEqual(first);
      }),
      { numRuns: NUMBER_OF_RUNS },
    );
  });

  it('never accepts sign-in details, however the address is written', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9]{1,8}$/),
        fc.stringMatching(/^[a-z0-9:]{0,8}$/),
        (user, password) => {
          const result = parseWebAddress(`https://${user}:${password}@example.org/a.md`);
          expect(result).toEqual({ ok: false, reason: 'hasUserInfo' });
        },
      ),
    );
  });
});
