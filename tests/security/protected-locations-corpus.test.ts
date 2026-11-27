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
};

describe('protected location corpus', () => {
  it('holds spellings to check', () => {
    expect(corpus.opensTheSection.length).toBeGreaterThan(0);
  });

  describe.each(['E:\\notes\\', '\\\\.\\E:\\notes\\'])('under %s', (root) => {
    it('every spelling windows opened as the section is inside the section and the notes app folder', () => {
      const paths = corpus.opensTheSection.map((spelling) => root + spelling);

      expect(paths.filter((path) => !isInsideProtectedSection(path))).toEqual([]);
      expect(paths.filter((path) => !isInsideNotesAppFolder(path))).toEqual([]);
    });
  });
});
