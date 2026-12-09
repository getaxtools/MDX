import { describe, expect, it } from 'vitest';
import { MAX_WEB_ADDRESS_LENGTH, parseWebAddress, type WebAddress } from './parseWebAddress';

function parsed(text: string): WebAddress {
  const result = parseWebAddress(text);
  if (!result.ok) throw new Error(`refused ${text}: ${result.reason}`);
  return result.address;
}

function reasonFor(text: string): string | undefined {
  const result = parseWebAddress(text);
  return result.ok ? undefined : result.reason;
}

describe('parse web address', () => {
  it('reads the parts of an https address', () => {
    expect(parsed('https://example.org/docs/guide.md?plain=1')).toEqual({
      href: 'https://example.org/docs/guide.md?plain=1',
      hostname: 'example.org',
      host: 'example.org',
      path: '/docs/guide.md',
      query: '?plain=1',
    });
  });

  it('plain http address refused', () => {
    expect(reasonFor('http://example.org/README.md')).toBe('notHttps');
  });

  it.each([
    'file:///c:/docs/readme.md',
    'javascript:alert(1)',
    'ftp://example.org/a.md',
    'data:text/plain,hi',
  ])('refuses the scheme of %s', (text) => {
    expect(reasonFor(text)).toBe('notHttps');
  });

  it('refuses text that has no scheme', () => {
    expect(reasonFor('example.org/README.md')).toBe('notHttps');
  });

  it('address with a password refused', () => {
    expect(reasonFor('https://user:secret@example.org/README.md')).toBe('hasUserInfo');
  });

  it.each([
    'https://user:secret@example.org/README.md',
    'https://user@example.org/README.md',
    'https://@example.org/README.md',
    'https://example.org:443@evil.example/README.md',
  ])('refuses sign-in details in %s', (text) => {
    expect(reasonFor(text)).toBe('hasUserInfo');
  });

  it('allows an at sign after the host', () => {
    expect(parsed('https://example.org/@scope/readme.md').path).toBe('/@scope/readme.md');
    expect(parsed('https://example.org/?mail=a@b.example').query).toBe('?mail=a@b.example');
  });

  it('refuses empty text', () => {
    expect(reasonFor('')).toBe('empty');
    expect(reasonFor('   \n')).toBe('empty');
  });

  it('accepts an address of exactly the longest length and refuses one character more', () => {
    const prefix = 'https://example.org/';
    const longest = prefix + 'a'.repeat(MAX_WEB_ADDRESS_LENGTH - prefix.length);

    expect(parsed(longest).href).toBe(longest);
    expect(reasonFor(`${longest}a`)).toBe('tooLong');
  });

  it('refuses an address that grows past the longest length once its characters are encoded', () => {
    const encodedGrowth = `https://example.org/${'é'.repeat(400)}`;

    expect(encodedGrowth.length).toBeLessThan(MAX_WEB_ADDRESS_LENGTH);
    expect(reasonFor(encodedGrowth)).toBe('tooLong');
  });

  it.each([
    'https://café.example/readme.md',
    'https://exаmple.org/readme.md',
    'https://example。org/readme.md',
    'https://ｅxample.org/readme.md',
    'https://xn--caf-dma.example/readme.md',
    'https://XN--caf-dma.example/readme.md',
  ])('refuses the international host in %s', (text) => {
    expect(reasonFor(text)).toBe('internationalHost');
  });

  it.each([
    'https://[::1]/readme.md',
    'https://[2001:db8::1]:8443/readme.md',
    'https://127.0.0.1/readme.md',
    'https://93.184.216.34/readme.md',
    'https://2130706433/readme.md',
    'https://0x7f.1/readme.md',
    'https://0177.0.0.1/readme.md',
  ])('refuses the address literal in %s', (text) => {
    expect(reasonFor(text)).toBe('ipAddressHost');
  });

  it('accepts an upper case scheme and lower-cases the host', () => {
    expect(parsed('HTTPS://Example.ORG/Docs/Guide.MD').href).toBe('https://example.org/Docs/Guide.MD');
  });

  it('ignores white space around the address', () => {
    expect(parsed('  https://example.org/a.md \r\n').href).toBe('https://example.org/a.md');
  });

  it.each([
    'https:example.org/a.md',
    'https:/example.org/a.md',
    'https:///example.org/a.md',
    'https:////example.org/a.md',
    'https:\\\\example.org\\a.md',
  ])('refuses the missing or extra slashes in %s', (text) => {
    expect(reasonFor(text)).toBe('invalidAddress');
  });

  it.each([
    'https://example.org\\@evil.example/a.md',
    'https://example.org/docs\\a.md',
    'https://example.org/a b.md',
    'https://example.org/a\tb.md',
    'https://exa\nmple.org/a.md',
    'https://example.org/a\u0000.md',
    'https://example.org/a\u007f.md',
    'https://example.org/\u202Egnp.md',
    'https://example.org/a\u200Bb.md',
    'https://example.org/a\u00A0b.md',
    'https://example.org/a\uFEFF.md',
    'https://example.org/\uD800.md',
  ])('refuses the unsafe characters in %j', (text) => {
    expect(reasonFor(text)).toBe('unsafeCharacters');
  });

  it.each([
    'https://example.org./a.md',
    'https://.example.org/a.md',
    'https://exa..mple.org/a.md',
    'https://-example.org/a.md',
    'https://exa_mple.org/a.md',
    'https://exa%6dple.org/a.md',
    'https://example.org:/a.md',
    'https://example.org:abc/a.md',
    'https://example.org:0/a.md',
    'https://example.org:65536/a.md',
    'https://example.org:123456/a.md',
    'https://example.org:80:80/a.md',
    'https:///',
    'https://',
    `https://${'a'.repeat(64)}.org/a.md`,
    `https://${'a.'.repeat(130)}org/a.md`,
  ])('refuses the malformed host or port in %s', (text) => {
    expect(reasonFor(text)).toBe('invalidAddress');
  });

  it('drops the default port and the fragment and keeps another port', () => {
    expect(parsed('https://example.org:443/a.md#intro').href).toBe('https://example.org/a.md');
    expect(parsed('https://example.org:0443/a.md').href).toBe('https://example.org/a.md');
    expect(parsed('https://example.org:8443/a.md')).toMatchObject({
      href: 'https://example.org:8443/a.md',
      hostname: 'example.org',
      host: 'example.org:8443',
    });
  });

  it('keeps the case of the path and the query', () => {
    expect(parsed('https://example.org/Docs/README.md?Ref=Main').href).toBe(
      'https://example.org/Docs/README.md?Ref=Main',
    );
  });

  it('gives a bare host the root path', () => {
    expect(parsed('https://example.org').path).toBe('/');
  });

  it('writes the hexadecimal digits of encoded characters in upper case', () => {
    expect(parsed('https://example.org/a%2fb%c3%a9.md?q=%e2%82%ac').href).toBe(
      'https://example.org/a%2Fb%C3%A9.md?q=%E2%82%AC',
    );
  });

  it('encodes non-ASCII characters of the path', () => {
    expect(parsed('https://example.org/café.md').path).toBe('/caf%C3%A9.md');
  });

  it.each([
    'https://example.org/a/../b.md',
    'https://example.org/a/./b.md',
    'https://example.org/a/%2e%2e/b.md',
    'https://example.org/a/%2E/b.md',
    'https://example.org/a/.%2e/b.md',
    'https://example.org/a/%252e%252e/b.md',
    'https://example.org/a/%25252e%25252e/b.md',
    'https://example.org/..',
  ])('refuses the dot segment in %s', (text) => {
    expect(reasonFor(text)).toBe('dotSegments');
  });

  it('allows dots inside names', () => {
    expect(parsed('https://example.org/v1.2/..hidden/a...md').path).toBe('/v1.2/..hidden/a...md');
  });

  it.each([
    'https://example.org/a%00.md',
    'https://example.org/a%0A.md',
    'https://example.org/a%7f.md',
    'https://example.org/a%5Cb.md',
    'https://example.org/?q=%5c',
  ])('refuses the encoded control or backslash in %s', (text) => {
    expect(reasonFor(text)).toBe('unsafeCharacters');
  });

  it.each(['https://example.org/100%.md', 'https://example.org/a%zz.md', 'https://example.org/?q=%4'])(
    'refuses the broken percent sign in %s',
    (text) => {
      expect(reasonFor(text)).toBe('invalidAddress');
    },
  );

  it('does not read a percent sign inside the fragment', () => {
    expect(parsed('https://example.org/a.md#100%').href).toBe('https://example.org/a.md');
  });

  it('allows a segment that is still encoded after three rounds of decoding', () => {
    expect(parsed('https://example.org/%25252541/a.md').path).toBe('/%25252541/a.md');
  });

  it.each([
    'https://dev.azure.com/o/p/_apis/git/repositories/r/items?path=/docs/../../x.md',
    'https://dev.azure.com/o/p/_apis/git/repositories/r/items?path=/docs/%2e%2e/x.md',
    'https://dev.azure.com/o/p/_git/r?path=/../x.md',
    'https://org.visualstudio.com/p/_apis/git/repositories/r/items?path=..%2F..%2Fx.md',
  ])('refuses the dot segment in the file option of %s', (text) => {
    expect(reasonFor(text)).toBe('dotSegments');
  });

  it('allows a path option with dots inside names', () => {
    expect(parsed('https://dev.azure.com/o/p/_git/r?path=/v1.2/a..md').href).toContain('path=/v1.2/a..md');
  });

  it('encodes a backtick in the query', () => {
    expect(parsed('https://example.org/a.md?q=`x').query).toBe('?q=%60x');
  });
});
