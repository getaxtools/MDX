import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalWebKey } from './canonicalWebKey';
import { parseWebAddress } from './parseWebAddress';

const HOSTS = [
  'github.com',
  'GitHub.com',
  'raw.githubusercontent.com',
  'gitlab.com',
  'git.example.org',
  'bitbucket.org',
  'codeberg.org:8443',
  'dev.azure.com',
  'org.visualstudio.com',
  'example.org:443',
];
const SEGMENTS = [
  'o',
  'r',
  'blob',
  'raw',
  'src',
  'branch',
  'tag',
  'commit',
  '-',
  '_git',
  '_apis',
  'git',
  'repositories',
  'items',
  'main',
  'A.md',
  '',
];
const QUERIES = [
  '',
  '?path=/README.md',
  '?path=/a.md&version=GBmain',
  '?path=/a.md&version=GTv1',
  '?plain=1',
  '?versionDescriptor.version=x&path=/a.md',
];
const structuredAddress = fc
  .tuple(
    fc.constantFrom(...HOSTS),
    fc.array(fc.constantFrom(...SEGMENTS), { maxLength: 9 }),
    fc.constantFrom(...QUERIES),
    fc.constantFrom('', '#top'),
  )
  .map(([host, segments, query, fragment]) => `https://${host}/${segments.join('/')}${query}${fragment}`);
const anyText = fc.oneof(fc.string({ unit: 'binary', maxLength: 80 }), structuredAddress, fc.webUrl());
const NUMBER_OF_RUNS = 3000;

describe('canonical web key properties', () => {
  it('never throws on any text', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        expect(() => canonicalWebKey(text)).not.toThrow();
      }),
      { numRuns: NUMBER_OF_RUNS },
    );
  });

  it('is stable when applied twice', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const key = canonicalWebKey(text);
        if (key === undefined) return;
        expect(canonicalWebKey(key)).toBe(key);
      }),
      { numRuns: NUMBER_OF_RUNS },
    );
  });

  it('is never anything but an https address of a plain host', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const key = canonicalWebKey(text);
        if (key === undefined) return;
        const parsed = parseWebAddress(key);
        expect(parsed.ok && parsed.address.href === key).toBe(true);
        expect(key.startsWith('https://')).toBe(true);
        expect(key).not.toContain('#');
      }),
      { numRuns: NUMBER_OF_RUNS },
    );
  });

  it('gives no key to an address the parser refuses', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        if (!parseWebAddress(text).ok) expect(canonicalWebKey(text)).toBeUndefined();
      }),
      { numRuns: NUMBER_OF_RUNS },
    );
  });
});
