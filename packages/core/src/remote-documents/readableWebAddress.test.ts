import { describe, expect, it } from 'vitest';
import { readableAddressPart, readableWebAddress, webAddressParts } from './readableWebAddress';
import { webDocumentLocation } from './webDocumentLocation';

describe('readableAddressPart', () => {
  it('decodes an encoded name into readable text', () => {
    expect(readableAddressPart('caf%C3%A9%20notes.md')).toBe('café notes.md');
  });

  it('decodes a combining accent and ordinary punctuation', () => {
    expect(readableAddressPart('cafe%CC%81%20%28v2%29%21.md')).toBe('cafe\u0301 (v2)!.md');
  });

  it.each([
    ['a right-to-left override', 'evil%E2%80%AEdm.exe'],
    ['a zero-width space', 'gui%E2%80%8Bde.md'],
    ['a control character', 'line%0Abreak.md'],
    ['a broken escape', 'half%E2%80.md'],
    ['a slash', 'owner%2Fguide.md'],
    ['a question mark', 'guide%3Fv%3D1.md'],
    ['a number sign', 'guide%23top.md'],
    ['a percent sign', '100%25.md'],
    ['a backslash', 'owner%5Cguide.md'],
    ['a division slash', 'owner%E2%88%95guide.md'],
    ['a fullwidth slash', 'owner%EF%BC%8Fguide.md'],
    ['a fraction slash', 'owner%E2%81%84guide.md'],
    ['a line separator', 'guide%E2%80%A8.md'],
    ['a Hangul filler', 'guide%E3%85%A4.md'],
    ['an ideographic space', 'guide%E3%80%80.md'],
    ['a no-break space', 'guide%C2%A0.md'],
    ['a Braille blank', 'guide%E2%A0%80.md'],
    ['a combining overlay', 'guide%CC%B8.md'],
    ['a private-use character', 'guide%EE%80%80.md'],
    ['a box-drawing diagonal', 'owner%E2%95%B1guide.md'],
    ['a reverse solidus operator', 'owner%E2%A7%B5guide.md'],
    ['a small reverse solidus', 'owner%EF%B9%A8guide.md'],
    ['a long overlay on a symbol', 'guide%E2%83%92.md'],
    ['a reverse solidus overlay', 'guide%E2%83%A5.md'],
  ])('keeps a part encoded when decoding would reveal %s', (_, part) => {
    expect(readableAddressPart(part)).toBe(part);
  });
});

describe('webAddressParts', () => {
  it('gives the host and the readable path segments of an address', () => {
    expect(webAddressParts('https://docs.example.org:8443/guides/caf%C3%A9/setup.md?x=1#top')).toEqual({
      host: 'docs.example.org:8443',
      pathSegments: ['guides', 'café', 'setup.md'],
    });
  });

  it('gives nothing for text that is not an address', () => {
    expect(webAddressParts('not an address')).toBeUndefined();
  });
});

describe('readableWebAddress', () => {
  it('shows the path decoded and the query and fragment as they are', () => {
    expect(readableWebAddress('https://docs.example.org/caf%C3%A9.md?q=%C3%A9#t%C3%A9')).toBe(
      'https://docs.example.org/café.md?q=%C3%A9#t%C3%A9',
    );
  });

  it('keeps hidden direction characters typed into an address encoded', () => {
    expect(readableWebAddress('https://docs.example.org/evil\u202Edm.md')).toBe(
      'https://docs.example.org/evil%E2%80%AEdm.md',
    );
  });
});

describe('webDocumentLocation', () => {
  it('names a document whose last segment hides a direction character by its encoded form', () => {
    expect(webDocumentLocation('https://docs.example.org/evil%E2%80%AEdm.md')?.fileName).toBe(
      'evil%E2%80%AEdm.md',
    );
  });

  it('names a document whose last segment encodes slashes without showing a slash', () => {
    const fileName = webDocumentLocation('https://docs.example.org/github.com%2Fowner%2Fguide.md')?.fileName;

    expect(fileName).toBe('github.com%2Fowner%2Fguide.md');
    expect(fileName).not.toContain('/');
  });
});
