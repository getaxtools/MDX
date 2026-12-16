import { describe, expect, it } from 'vitest';
import { canonicalWebKey } from './canonicalWebKey';
import { resolveWebLink } from './resolveWebLink';

const DOCUMENT = 'https://example.org/docs/index.md';
const GITHUB_README = 'https://github.com/o/r/raw/main/README.md';
const AZURE_DOCUMENT =
  'https://dev.azure.com/org/proj/_apis/git/repositories/repo/items?path=/docs/index.md&versionDescriptor.version=main&versionDescriptor.versionType=branch&api-version=7.1';

describe('resolve web link', () => {
  describe('links to Markdown files', () => {
    it('relative markdown link', () => {
      expect(resolveWebLink(DOCUMENT, 'guide/setup.md')).toEqual({
        kind: 'webDocument',
        key: 'https://example.org/docs/guide/setup.md',
        fragment: '',
      });
    });

    it.each([
      ['./setup.md', 'https://example.org/docs/setup.md'],
      ['../README.md', 'https://example.org/README.md'],
      ['../../README.md', 'https://example.org/README.md'],
      ['/root/Notes.MARKDOWN', 'https://example.org/root/Notes.MARKDOWN'],
      ['sub/', undefined],
      ['//other.example/a.md', 'https://other.example/a.md'],
      ['https://other.example/a.md', 'https://other.example/a.md'],
      ['HTTPS://Other.Example/a.md', 'https://other.example/a.md'],
    ])('resolves %s', (href, key) => {
      const target = resolveWebLink(DOCUMENT, href);

      expect(target.kind === 'webDocument' ? target.key : undefined).toBe(key);
    });

    it('keeps the fragment of a link to another document', () => {
      expect(resolveWebLink(DOCUMENT, 'setup.md#install')).toEqual({
        kind: 'webDocument',
        key: 'https://example.org/docs/setup.md',
        fragment: 'install',
      });
    });

    it('opens the page of a Markdown file on a known host as its raw file', () => {
      expect(resolveWebLink(DOCUMENT, 'https://github.com/o/r/blob/main/docs/a.md')).toEqual({
        kind: 'webDocument',
        key: 'https://github.com/o/r/raw/main/docs/a.md',
        fragment: '',
      });
    });

    it('resolves a relative link of an azure devops document against its file path', () => {
      const target = resolveWebLink(AZURE_DOCUMENT, '../README.md');

      expect(target).toEqual({
        kind: 'webDocument',
        key: 'https://dev.azure.com/org/proj/_apis/git/repositories/repo/items?path=/README.md&versionDescriptor.version=main&versionDescriptor.versionType=branch&api-version=7.1',
        fragment: '',
      });
    });
  });

  describe('links for the browser', () => {
    it('link to a source file', () => {
      expect(resolveWebLink(GITHUB_README, 'src/main.rs')).toEqual({
        kind: 'browser',
        address: 'https://github.com/o/r/blob/main/src/main.rs',
      });
    });

    it('gives the page of a file of an azure devops document', () => {
      expect(resolveWebLink(AZURE_DOCUMENT, 'diagram.png')).toEqual({
        kind: 'browser',
        address: 'https://dev.azure.com/org/proj/_git/repo?path=/docs/diagram.png&version=GBmain',
      });
    });

    it('gives the address as written for a host without a page form', () => {
      expect(resolveWebLink(DOCUMENT, 'https://example.org/page.html?x=1')).toEqual({
        kind: 'browser',
        address: 'https://example.org/page.html?x=1',
      });
      expect(resolveWebLink(DOCUMENT, 'files/data.csv')).toEqual({
        kind: 'browser',
        address: 'https://example.org/docs/files/data.csv',
      });
    });

    it('keeps the fragment', () => {
      expect(resolveWebLink(DOCUMENT, 'https://example.org/page.html#top')).toEqual({
        kind: 'browser',
        address: 'https://example.org/page.html#top',
      });
    });

    it('gives the page of a non-Markdown file that was linked by its page address', () => {
      expect(resolveWebLink(DOCUMENT, 'https://github.com/o/r/blob/main/src/main.rs')).toEqual({
        kind: 'browser',
        address: 'https://github.com/o/r/blob/main/src/main.rs',
      });
    });
  });

  describe('anchors', () => {
    it('keeps a link that starts with a hash inside the document', () => {
      expect(resolveWebLink(DOCUMENT, '#install')).toEqual({ kind: 'anchor', fragment: 'install' });
    });

    it('reads a link to the document itself with a fragment as an anchor', () => {
      expect(resolveWebLink(DOCUMENT, 'index.md#usage')).toEqual({ kind: 'anchor', fragment: 'usage' });
      expect(resolveWebLink(GITHUB_README, 'https://github.com/o/r/blob/main/README.md#usage')).toEqual({
        kind: 'anchor',
        fragment: 'usage',
      });
    });
  });

  describe('refused links', () => {
    it.each([
      ['javascript:alert(1)', 'notHttps'],
      ['JavaScript:alert(1)', 'notHttps'],
      ['ja\tvascript:alert(1)', 'unsafeCharacters'],
      ['http://example.org/a.md', 'notHttps'],
      ['file:///c:/docs/a.md', 'notHttps'],
      ['mailto:someone@example.org', 'notHttps'],
      ['data:text/html,hello', 'notHttps'],
      ['C:/docs/a.md', 'notHttps'],
      ['https:a.md', 'invalidAddress'],
      ['https:/example.org/a.md', 'invalidAddress'],
      ['//user:secret@example.org/a.md', 'hasUserInfo'],
      ['https://user@example.org/a.md', 'hasUserInfo'],
      ['//127.0.0.1/a.md', 'ipAddressHost'],
      ['https://[::1]/a.md', 'ipAddressHost'],
      ['https://exаmple.org/a.md', 'internationalHost'],
      ['//example。org/a.md', 'internationalHost'],
      ['\\\\evil.example\\a.md', 'unsafeCharacters'],
      ['/\\evil.example/a.md', 'unsafeCharacters'],
      ['a b.md', 'unsafeCharacters'],
      ['a\u202Eb.md', 'unsafeCharacters'],
      ['a%00.md', 'unsafeCharacters'],
      ['%2e%2e/secret.md', 'dotSegments'],
      ['docs/%2E./secret.md', 'dotSegments'],
      ['%252e%252e/secret.md', 'dotSegments'],
      ['///evil.example/a.md', 'invalidAddress'],
      ['100%.md', 'invalidAddress'],
      ['', 'empty'],
      ['   ', 'empty'],
    ])('refuses %j', (href, reason) => {
      expect(resolveWebLink(DOCUMENT, href)).toEqual({ kind: 'refused', reason });
    });

    it('refuses a fragment with unsafe characters', () => {
      expect(resolveWebLink(DOCUMENT, '#a\u202Eb')).toEqual({ kind: 'refused', reason: 'unsafeCharacters' });
    });

    it('refuses to resolve a relative link against a document key that is not a web address', () => {
      expect(resolveWebLink('c:\\docs\\index.md', 'a.md')).toEqual({
        kind: 'refused',
        reason: 'invalidDocumentKey',
      });
    });
  });

  describe('security', () => {
    it.each(['#"onmouseover=alert(1)', '#a"b<c>`d', '#café'])(
      'encodes the fragment of a browser address built from %j',
      (fragment) => {
        const target = resolveWebLink(DOCUMENT, `https://evil.example/x.html${fragment}`);

        expect(target.kind).toBe('browser');
        const address = target.kind === 'browser' ? target.address : '';
        expect(new URL(address).href).toBe(address);
        expect(address).not.toMatch(/["<>`]|[^!-~]/);
      },
    );

    it('refuses dot segments hidden in the file option of an azure devops document', () => {
      expect(resolveWebLink(AZURE_DOCUMENT, '..%2F..%2Fx.md')).toEqual({
        kind: 'refused',
        reason: 'dotSegments',
      });
    });

    it('opens a path option as a file only for an azure devops items address', () => {
      expect(resolveWebLink(DOCUMENT, 'https://evil.example/dl.exe?path=a.md').kind).toBe('browser');
    });

    it('does not open an azure devops items address without a file as a document', () => {
      const items = 'https://dev.azure.com/o/p/_apis/git/repositories/r/items?api-version=7.1';

      expect(resolveWebLink(DOCUMENT, items).kind).toBe('browser');
    });

    it('gives a key that is already canonical for a nested page address', () => {
      const target = resolveWebLink(DOCUMENT, 'https://github.com/o/r/blob/x/-/blob/main/y.md');

      expect(target.kind === 'webDocument' ? canonicalWebKey(target.key) === target.key : false).toBe(true);
    });
  });
});
