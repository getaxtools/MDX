import { describe, expect, it } from 'vitest';
import { resolveWebImage } from './resolveWebImage';

const DOCUMENT = 'https://example.org/docs/index.md';
const AZURE_DOCUMENT =
  'https://dev.azure.com/org/proj/_apis/git/repositories/repo/items?path=/docs/index.md&versionDescriptor.version=main&versionDescriptor.versionType=branch&api-version=7.1';

describe('resolve web image', () => {
  it.each([
    ['images/diagram.png', 'https://example.org/docs/images/diagram.png'],
    ['./shot.png', 'https://example.org/docs/shot.png'],
    ['../logo.svg', 'https://example.org/logo.svg'],
    ['/assets/a.png', 'https://example.org/assets/a.png'],
    ['//other.example/a.png', 'https://other.example/a.png'],
    ['https://other.example/a.png', 'https://other.example/a.png'],
    ['HTTPS://Other.Example/a.png', 'https://other.example/a.png'],
  ])('resolves %s', (source, address) => {
    expect(resolveWebImage(DOCUMENT, source)).toBe(address);
  });

  it.each([
    ['http://example.org/a.png'],
    ['data:image/png;base64,iVBORw0KGgo='],
    ['javascript:alert(1)'],
    ['file:///C:/secret.png'],
    ['mdx-image://localhost/a.png'],
    ['blob:https://example.org/abc'],
  ])('refuses the scheme of %s', (source) => {
    expect(resolveWebImage(DOCUMENT, source)).toBeUndefined();
  });

  it.each([['https://user:pass@example.org/a.png'], ['https://127.0.0.1/a.png'], ['https://[::1]/a.png']])(
    'refuses %s',
    (source) => {
      expect(resolveWebImage(DOCUMENT, source)).toBeUndefined();
    },
  );

  it.each([
    [''],
    ['   '],
    ['#only-a-fragment'],
    ['%2e%2e/b.png'],
    ['%252e%252e/b.png'],
    ['a\\b.png'],
    ['a\u0000b.png'],
  ])('refuses the reference %j', (source) => {
    expect(resolveWebImage(DOCUMENT, source)).toBeUndefined();
  });

  it('drops the fragment of a picture reference', () => {
    expect(resolveWebImage(DOCUMENT, 'shot.png#middle')).toBe('https://example.org/docs/shot.png');
  });

  it('resolves against the file an items address carries in its path option', () => {
    expect(resolveWebImage(AZURE_DOCUMENT, 'images/diagram.png')).toBe(
      'https://dev.azure.com/org/proj/_git/repo?path=/docs/images/diagram.png&version=GBmain',
    );
  });

  it('keeps a picture that climbs past the root on the document host', () => {
    expect(resolveWebImage(DOCUMENT, '../../../../etc/passwd.png')).toBe(
      'https://example.org/etc/passwd.png',
    );
  });

  // The sanitizer's hold-back reads the source text, so a relative reference reaches this resolver
  // even while remote pictures are held back. That makes refusing it here the whole protection.
  it('turns a relative reference the sanitizer let through into a remote address', () => {
    expect(resolveWebImage(DOCUMENT, 'images/diagram.png')).toBe(
      'https://example.org/docs/images/diagram.png',
    );
  });

  // Nothing downstream compares the picture's host with the document's, so this is the only
  // place the decision is made: agreeing to a document's pictures agrees to the hosts it names.
  it('allows a picture on a host other than the document, as a browser would', () => {
    expect(resolveWebImage(DOCUMENT, 'https://cdn.example.net/a.png')).toBe('https://cdn.example.net/a.png');
    expect(resolveWebImage(DOCUMENT, '//cdn.example.net/a.png')).toBe('https://cdn.example.net/a.png');
  });

  it('refuses a picture when the document key is not an address', () => {
    expect(resolveWebImage(String.raw`C:\Docs\local.md`, 'images/diagram.png')).toBeUndefined();
  });
});
