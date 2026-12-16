import { describe, expect, it } from 'vitest';
import { toPageAddress, toRawAddress } from './hostRewrites';
import { parseWebAddress, type WebAddress } from './parseWebAddress';

function address(text: string): WebAddress {
  const result = parseWebAddress(text);
  if (!result.ok) throw new Error(`refused ${text}: ${result.reason}`);
  return result.address;
}

function rawOf(page: string): string {
  return toRawAddress(address(page)).href;
}

function pageOf(raw: string): string | undefined {
  return toPageAddress(address(raw))?.href;
}

describe('host rewrites', () => {
  describe('github', () => {
    it('github file page', () => {
      expect(rawOf('https://github.com/owner/repo/blob/main/docs/intro.md')).toBe(
        'https://github.com/owner/repo/raw/main/docs/intro.md',
      );
    });

    it('keeps a branch name with slashes in the path of the raw file', () => {
      expect(rawOf('https://github.com/o/r/blob/feature/login/docs/a.md')).toBe(
        'https://github.com/o/r/raw/feature/login/docs/a.md',
      );
    });

    it('drops the view options of the page', () => {
      expect(rawOf('https://github.com/o/r/blob/main/README.md?plain=1')).toBe(
        'https://github.com/o/r/raw/main/README.md',
      );
    });

    it('leaves raw addresses and pages that are not files as they are', () => {
      for (const text of [
        'https://github.com/o/r/raw/main/README.md',
        'https://raw.githubusercontent.com/o/r/main/README.md',
        'https://github.com/o/r/tree/main/docs',
        'https://github.com/o/r/blob/main',
        'https://github.com/o/r/issues/4',
        'https://github.com/o/r',
      ]) {
        expect(rawOf(text)).toBe(address(text).href);
      }
    });

    it('does not rewrite a look-alike host', () => {
      expect(rawOf('https://github.com.example.org/o/r/blob/main/a.md')).toBe(
        'https://github.com.example.org/o/r/blob/main/a.md',
      );
    });

    it('gives the page of a raw file', () => {
      expect(pageOf('https://github.com/o/r/raw/main/docs/a.md')).toBe(
        'https://github.com/o/r/blob/main/docs/a.md',
      );
      expect(pageOf('https://raw.githubusercontent.com/o/r/main/docs/a.md')).toBe(
        'https://github.com/o/r/blob/main/docs/a.md',
      );
    });
  });

  describe('gitlab', () => {
    it('turns a file page on gitlab.com into its raw file', () => {
      expect(rawOf('https://gitlab.com/group/project/-/blob/main/README.md')).toBe(
        'https://gitlab.com/group/project/-/raw/main/README.md',
      );
    });

    it('self-hosted gitlab file page', () => {
      expect(rawOf('https://git.example.org/group/sub/project/-/blob/main/README.md')).toBe(
        'https://git.example.org/group/sub/project/-/raw/main/README.md',
      );
    });

    it('rewrites once even when a later path segment looks like a file page', () => {
      expect(rawOf('https://gitlab.com/g/p/-/blob/main/-/blob/x.md')).toBe(
        'https://gitlab.com/g/p/-/raw/main/-/blob/x.md',
      );
    });

    it('leaves other pages of the project as they are', () => {
      expect(rawOf('https://gitlab.com/g/p/-/tree/main/docs')).toBe(
        'https://gitlab.com/g/p/-/tree/main/docs',
      );
      expect(rawOf('https://gitlab.com/g/p/-/blob/main')).toBe('https://gitlab.com/g/p/-/blob/main');
    });

    it('gives the page of a raw file', () => {
      expect(pageOf('https://git.example.org/g/s/p/-/raw/main/README.md')).toBe(
        'https://git.example.org/g/s/p/-/blob/main/README.md',
      );
    });
  });

  describe('bitbucket cloud', () => {
    it('turns a file page into its raw file', () => {
      expect(rawOf('https://bitbucket.org/workspace/repo/src/main/docs/a.md')).toBe(
        'https://bitbucket.org/workspace/repo/raw/main/docs/a.md',
      );
    });

    it('leaves the same path on another host as it is', () => {
      expect(rawOf('https://example.org/workspace/repo/src/main/a.md')).toBe(
        'https://example.org/workspace/repo/src/main/a.md',
      );
    });

    it('gives the page of a raw file', () => {
      expect(pageOf('https://bitbucket.org/w/r/raw/main/a.md')).toBe(
        'https://bitbucket.org/w/r/src/main/a.md',
      );
    });
  });

  describe('codeberg, gitea and forgejo', () => {
    it.each(['branch', 'tag', 'commit'])('turns a %s file page into its raw file', (kind) => {
      expect(rawOf(`https://codeberg.org/owner/repo/src/${kind}/v1/docs/a.md`)).toBe(
        `https://codeberg.org/owner/repo/raw/${kind}/v1/docs/a.md`,
      );
    });

    it('turns a file page on a self-hosted host with a port into its raw file', () => {
      expect(rawOf('https://git.example.org:8443/o/r/src/branch/main/a.md')).toBe(
        'https://git.example.org:8443/o/r/raw/branch/main/a.md',
      );
    });

    it('leaves a path without a branch, tag or commit as it is', () => {
      expect(rawOf('https://codeberg.org/o/r/src/main/a.md')).toBe('https://codeberg.org/o/r/src/main/a.md');
    });

    it('gives the page of a raw file', () => {
      expect(pageOf('https://codeberg.org/o/r/raw/branch/main/a.md')).toBe(
        'https://codeberg.org/o/r/src/branch/main/a.md',
      );
    });

    it('has no page for a raw file of the default branch', () => {
      expect(pageOf('https://codeberg.org/o/r/raw/HEAD/a.md')).toBeUndefined();
    });
  });

  describe('azure devops', () => {
    const itemsStart = 'https://dev.azure.com/org/proj/_apis/git/repositories/repo/items';

    it('turns a file page into the items address of its branch', () => {
      expect(rawOf('https://dev.azure.com/org/proj/_git/repo?path=/docs/README.md&version=GBmain')).toBe(
        `${itemsStart}?path=/docs/README.md&versionDescriptor.version=main&versionDescriptor.versionType=branch&api-version=7.1`,
      );
    });

    it('reads tags and commits from the version', () => {
      expect(rawOf('https://dev.azure.com/org/proj/_git/repo?path=/a.md&version=GTv1.0')).toContain(
        'versionDescriptor.version=v1.0&versionDescriptor.versionType=tag',
      );
      expect(rawOf('https://dev.azure.com/org/proj/_git/repo?path=/a.md&version=GCabc123')).toContain(
        'versionDescriptor.version=abc123&versionDescriptor.versionType=commit',
      );
    });

    it('asks for the default branch when the page names no version', () => {
      expect(rawOf('https://dev.azure.com/org/proj/_git/repo?path=/README.md')).toBe(
        `${itemsStart}?path=/README.md&api-version=7.1`,
      );
    });

    it('turns a page on a visualstudio.com host into an address on the same host', () => {
      expect(rawOf('https://org.visualstudio.com/proj/_git/repo?path=/README.md&version=GBmain')).toBe(
        'https://org.visualstudio.com/proj/_apis/git/repositories/repo/items?path=/README.md&versionDescriptor.version=main&versionDescriptor.versionType=branch&api-version=7.1',
      );
    });

    it('leaves a repository page without a file as it is', () => {
      expect(rawOf('https://dev.azure.com/org/proj/_git/repo')).toBe(
        'https://dev.azure.com/org/proj/_git/repo',
      );
    });

    it('leaves a version of an unknown kind out', () => {
      expect(rawOf('https://dev.azure.com/org/proj/_git/repo?path=/a.md&version=XYmain')).toBe(
        `${itemsStart}?path=/a.md&api-version=7.1`,
      );
    });

    it('gives the page of an items address', () => {
      expect(
        pageOf(
          `${itemsStart}?path=/docs/README.md&versionDescriptor.version=main&versionDescriptor.versionType=branch&api-version=7.1`,
        ),
      ).toBe('https://dev.azure.com/org/proj/_git/repo?path=/docs/README.md&version=GBmain');
    });
  });

  it('leaves an address of an unknown host as it is and gives it no page', () => {
    expect(rawOf('https://example.org/docs/blob/main/a.md')).toBe('https://example.org/docs/blob/main/a.md');
    expect(pageOf('https://example.org/docs/a.md')).toBeUndefined();
  });

  it.each([
    'https://github.com/o/r/blob/main/docs/a.md',
    'https://github.com/o/r/blob/feature/x/a.md',
    'https://gitlab.com/g/s/p/-/blob/main/a.md',
    'https://git.example.org/g/p/-/blob/v1/a.md',
    'https://bitbucket.org/w/r/src/main/a.md',
    'https://codeberg.org/o/r/src/branch/main/a.md',
    'https://gitea.com/o/r/src/tag/v1/a.md',
    'https://git.example.org/o/r/src/commit/abc123/a.md',
    'https://dev.azure.com/org/proj/_git/repo?path=/a.md&version=GBmain',
    'https://org.visualstudio.com/proj/_git/repo?path=/docs/a.md&version=GTv1',
  ])('gets the page back after a round trip through the raw file of %s', (page) => {
    expect(pageOf(rawOf(page))).toBe(page);
  });

  it('leaves an address as it is when its raw form would be too long', () => {
    const longPath = 'a'.repeat(1900);
    const page = `https://dev.azure.com/org/proj/_git/repo?path=/${longPath}.md&version=GBmain`;

    expect(rawOf(page)).toBe(page);
  });
});
