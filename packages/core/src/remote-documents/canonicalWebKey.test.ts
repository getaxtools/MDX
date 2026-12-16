import { describe, expect, it } from 'vitest';
import { canonicalWebKey } from './canonicalWebKey';

describe('canonical web key', () => {
  it('page and raw forms are the same document', () => {
    const page = canonicalWebKey('https://github.com/o/r/blob/main/README.md');
    const raw = canonicalWebKey('https://GitHub.com/o/r/raw/main/README.md#usage');

    expect(page).toBe('https://github.com/o/r/raw/main/README.md');
    expect(raw).toBe(page);
  });

  it('lower-cases the host and keeps the case of the path', () => {
    expect(canonicalWebKey('HTTPS://Docs.Example.ORG/Guide/Setup.MD')).toBe(
      'https://docs.example.org/Guide/Setup.MD',
    );
  });

  it('drops the default port and keeps another port', () => {
    expect(canonicalWebKey('https://example.org:443/a.md')).toBe('https://example.org/a.md');
    expect(canonicalWebKey('https://example.org:8443/a.md')).toBe('https://example.org:8443/a.md');
  });

  it('drops the fragment', () => {
    expect(canonicalWebKey('https://example.org/a.md#section')).toBe('https://example.org/a.md');
  });

  it('keeps the query of an address that is not rewritten', () => {
    expect(canonicalWebKey('https://example.org/a.md?version=2')).toBe('https://example.org/a.md?version=2');
  });

  it('gives the page of a self-hosted gitlab file the key of its raw file', () => {
    expect(canonicalWebKey('https://git.example.org/g/p/-/blob/main/README.md')).toBe(
      'https://git.example.org/g/p/-/raw/main/README.md',
    );
  });

  it('gives an azure devops page the key of its items address', () => {
    expect(canonicalWebKey('https://dev.azure.com/org/proj/_git/repo?path=/README.md&version=GBmain')).toBe(
      'https://dev.azure.com/org/proj/_apis/git/repositories/repo/items?path=/README.md&versionDescriptor.version=main&versionDescriptor.versionType=branch&api-version=7.1',
    );
  });

  it('gives a repository home its own address as the key', () => {
    expect(canonicalWebKey('https://GitHub.com/owner/repo/')).toBe('https://github.com/owner/repo/');
  });

  it.each([
    'http://example.org/a.md',
    'https://user:secret@example.org/a.md',
    'https://127.0.0.1/a.md',
    'https://example.org/a/../b.md',
    'C:\\docs\\a.md',
    '',
  ])('gives no key for %j', (text) => {
    expect(canonicalWebKey(text)).toBeUndefined();
  });

  it.each([
    'https://github.com/o/r/blob/x/-/blob/main/y.md',
    'https://git.example.org/o/r/src/branch/x/-/blob/main/y.md',
    'https://git.example.org/g/p/-/blob/x/src/branch/main/y.md',
    'https://dev.azure.com/o/-/blob/x/_git/repo?path=/a.md',
    'https://bitbucket.org/o/r/src/x/-/blob/main/y.md',
  ])('gives the same key when applied again to the key of %s', (text) => {
    const key = canonicalWebKey(text);

    expect(key).toBeDefined();
    expect(canonicalWebKey(key ?? '')).toBe(key);
  });

  it('leaves a github address that is a page of another host family as it is', () => {
    expect(canonicalWebKey('https://github.com/o/r/blob/x/-/blob/main/y.md')).toBe(
      'https://github.com/o/r/raw/x/-/blob/main/y.md',
    );
    expect(canonicalWebKey('https://dev.azure.com/o/-/blob/x/_git/repo?path=/a.md')).toContain('/_apis/git/');
  });

  it('keeps every short path stable on every host family', () => {
    const symbols = ['-', 'blob', 'raw', 'src', 'branch', 'tag', 'commit', '_git', 'x'];
    const hosts = [
      'github.com',
      'gitlab.com',
      'bitbucket.org',
      'codeberg.org',
      'dev.azure.com',
      'git.example.org',
    ];
    const unstable: string[] = [];
    const visit = (host: string, location: { prefix: string; segments: string[] }, depth: number): void => {
      const { prefix, segments } = location;
      for (const query of host === 'dev.azure.com' ? ['', '?path=/a.md'] : ['']) {
        const text = `https://${host}/${prefix}${segments.join('/')}${query}`;
        const key = canonicalWebKey(text);
        if (key !== undefined && canonicalWebKey(key) !== key) unstable.push(text);
      }
      if (depth === 0) return;
      for (const symbol of symbols) visit(host, { prefix, segments: [...segments, symbol] }, depth - 1);
    };

    for (const host of hosts) {
      for (const prefix of ['', 'o/r/']) {
        for (const first of symbols) visit(host, { prefix, segments: [first] }, 4);
      }
    }

    expect(unstable).toEqual([]);
  }, 120_000);
});
