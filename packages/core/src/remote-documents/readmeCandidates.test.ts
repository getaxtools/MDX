import { describe, expect, it } from 'vitest';
import { parseWebAddress, type WebAddress } from './parseWebAddress';
import { readmeCandidates } from './readmeCandidates';

function address(text: string): WebAddress {
  const result = parseWebAddress(text);
  if (!result.ok) throw new Error(`refused ${text}: ${result.reason}`);
  return result.address;
}

function candidatesOf(home: string): string[] {
  return readmeCandidates(address(home)).map((candidate) => candidate.href);
}

describe('readme candidates', () => {
  it('repository home with a readme: tries README.md and then readme.md on HEAD', () => {
    expect(candidatesOf('https://github.com/owner/repo')).toEqual([
      'https://github.com/owner/repo/raw/HEAD/README.md',
      'https://github.com/owner/repo/raw/HEAD/readme.md',
    ]);
  });

  it('reads a trailing slash, a query and a fragment as the same home', () => {
    const expected = candidatesOf('https://github.com/owner/repo');

    expect(candidatesOf('https://github.com/owner/repo/')).toEqual(expected);
    expect(candidatesOf('https://github.com/owner/repo?tab=readme-ov-file#readme')).toEqual(expected);
  });

  it('tries the raw address of a gitlab project, with subgroups', () => {
    expect(candidatesOf('https://gitlab.com/group/sub/project')).toEqual([
      'https://gitlab.com/group/sub/project/-/raw/HEAD/README.md',
      'https://gitlab.com/group/sub/project/-/raw/HEAD/readme.md',
    ]);
  });

  it('tries bitbucket, codeberg and gitea homes', () => {
    expect(candidatesOf('https://bitbucket.org/workspace/repo')).toEqual([
      'https://bitbucket.org/workspace/repo/raw/HEAD/README.md',
      'https://bitbucket.org/workspace/repo/raw/HEAD/readme.md',
    ]);
    expect(candidatesOf('https://codeberg.org/o/r')).toEqual([
      'https://codeberg.org/o/r/raw/HEAD/README.md',
      'https://codeberg.org/o/r/raw/HEAD/readme.md',
    ]);
    expect(candidatesOf('https://gitea.com/o/r')).toHaveLength(2);
  });

  it('tries the items address of the default branch for an azure devops repository', () => {
    expect(candidatesOf('https://dev.azure.com/org/proj/_git/repo')).toEqual([
      'https://dev.azure.com/org/proj/_apis/git/repositories/repo/items?path=/README.md&api-version=7.1',
    ]);
    expect(candidatesOf('https://org.visualstudio.com/proj/_git/repo')).toHaveLength(1);
  });

  it.each([
    'https://github.com/owner',
    'https://github.com/owner/repo/issues',
    'https://github.com/owner/repo/blob/main/README.md',
    'https://github.com/settings/profile',
    'https://github.com/orgs/acme',
    'https://gitlab.com/group',
    'https://gitlab.com/g/p/-/tree/main',
    'https://gitlab.com/groups/g/p',
    'https://bitbucket.org/w/r/src/main',
    'https://codeberg.org/o/r/issues',
    'https://dev.azure.com/org/proj/_git/repo?path=/README.md',
    'https://example.org/owner/repo',
    'https://git.example.org/group/project',
    'https://example.org/',
  ])('gives no candidate for %s', (text) => {
    expect(candidatesOf(text)).toEqual([]);
  });

  it('repository without a readme is tried at most twice', () => {
    for (const home of [
      'https://github.com/o/r',
      'https://gitlab.com/g/s/p',
      'https://bitbucket.org/w/r',
      'https://codeberg.org/o/r',
      'https://dev.azure.com/org/proj/_git/repo',
    ]) {
      expect(candidatesOf(home).length).toBeLessThanOrEqual(2);
    }
  });

  it('leaves out a candidate whose address would be too long', () => {
    const longOwner = 'a'.repeat(2020);

    expect(candidatesOf(`https://github.com/${longOwner}/r`)).toEqual([]);
  });
});
