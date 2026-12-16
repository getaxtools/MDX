import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isInsideNotesAppFolder, isInsideProtectedSection } from '@mdx/core';
import { describe, expect, it } from 'vitest';

const CORPUS_FILE = join(
  import.meta.dirname,
  '..',
  'fixtures',
  'protected-locations',
  'section-spellings.json',
);

const corpus = JSON.parse(readFileSync(CORPUS_FILE, 'utf8')) as {
  readonly opensTheSection: readonly string[];
  readonly opensASetAsideCopy: readonly string[];
  readonly opensWithoutNormalizing: readonly string[];
};

function pathsMissedByTheChecks(root: string, spellings: readonly string[]): readonly string[] {
  return spellings
    .map((spelling) => root + spelling)
    .filter((path) => !isInsideProtectedSection(path) || !isInsideNotesAppFolder(path));
}

describe('protected location corpus', () => {
  it('holds spellings to check', () => {
    expect(corpus.opensTheSection.length).toBeGreaterThan(0);
    expect(corpus.opensASetAsideCopy.length).toBeGreaterThan(0);
    expect(corpus.opensWithoutNormalizing.length).toBeGreaterThan(0);
  });

  describe.each(['E:\\notes\\', '\\\\.\\E:\\notes\\', '\\\\server\\share\\notes\\'])('under %s', (root) => {
    it('every spelling windows opened as the section is inside the section and the notes app folder', () => {
      expect(pathsMissedByTheChecks(root, corpus.opensTheSection)).toEqual([]);
    });

    it('every spelling windows opened as a set-aside copy of the section is inside the section and the notes app folder', () => {
      expect(pathsMissedByTheChecks(root, corpus.opensASetAsideCopy)).toEqual([]);
    });
  });

  describe.each(['\\\\?\\E:\\notes\\', '\\\\?\\UNC\\server\\share\\notes\\'])('under %s', (root) => {
    it('every spelling windows opened without normalizing is inside the section and the notes app folder', () => {
      expect(pathsMissedByTheChecks(root, corpus.opensWithoutNormalizing)).toEqual([]);
    });
  });
});
