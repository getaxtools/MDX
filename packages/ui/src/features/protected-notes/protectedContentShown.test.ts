import { protectedNoteLocation, type DocumentLocation } from '@mdx/platform';
import { describe, expect, it } from 'vitest';
import { isProtectedContentShown } from './protectedContentShown';

const PLAIN_NOTE: DocumentLocation = {
  canonicalKey: 'e:\\journal\\shopping.md',
  displayPath: 'E:\\Journal\\Shopping.md',
  fileName: 'Shopping.md',
};
const PROTECTED_NOTE = protectedNoteLocation('e:\\journal', 'note-1', 'Bank details');
const SECTION_FILE: DocumentLocation = {
  canonicalKey: 'e:\\journal\\.mdx-notes\\protected\\note-1.bin',
  displayPath: 'E:\\Journal\\.mdx-notes\\protected\\note-1.bin',
  fileName: 'note-1.bin',
};

describe('whether protected content can be on screen', () => {
  it('is shown while the section is unlocked, even with no note open', () => {
    const isShown = isProtectedContentShown({ isSectionUnlocked: true, openLocations: [] });

    expect(isShown).toBe(true);
  });

  it('is shown while the active document is a protected note', () => {
    const isShown = isProtectedContentShown({
      isSectionUnlocked: false,
      activeDocument: PROTECTED_NOTE,
      openLocations: [],
    });

    expect(isShown).toBe(true);
  });

  it('is shown while the active document is a file inside the protected section', () => {
    const isShown = isProtectedContentShown({
      isSectionUnlocked: false,
      activeDocument: SECTION_FILE,
      openLocations: [],
    });

    expect(isShown).toBe(true);
  });

  it('is shown while a protected note is open in a tab behind a plain note', () => {
    const isShown = isProtectedContentShown({
      isSectionUnlocked: false,
      activeDocument: PLAIN_NOTE,
      openLocations: [PLAIN_NOTE, PROTECTED_NOTE],
    });

    expect(isShown).toBe(true);
  });

  it('is not shown while the section is locked and only plain notes are open', () => {
    const isShown = isProtectedContentShown({
      isSectionUnlocked: false,
      activeDocument: PLAIN_NOTE,
      openLocations: [PLAIN_NOTE],
    });

    expect(isShown).toBe(false);
  });
});
