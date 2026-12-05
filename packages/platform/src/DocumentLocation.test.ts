import { describe, expect, it } from 'vitest';
import {
  hasFile,
  isProtectedNoteKey,
  isUntitledLocation,
  isViewLocation,
  protectedNoteIdOf,
  protectedNoteLocation,
  untitledLocation,
  viewLocation,
} from './DocumentLocation';

describe('document locations', () => {
  it('a view location is keyed by its view, not by a path', () => {
    const view = viewLocation('spec-dashboard:c:\\projects\\shop|', 'Dashboard - shop');

    expect(view).toEqual({
      canonicalKey: 'view:spec-dashboard:c:\\projects\\shop|',
      displayPath: 'Dashboard - shop',
      fileName: 'Dashboard - shop',
    });
    expect(isViewLocation(view)).toBe(true);
    expect(isUntitledLocation(view)).toBe(false);
  });

  it('only a location of a file on disk has a file', () => {
    const file = {
      canonicalKey: 'c:\\docs\\guide.md',
      displayPath: 'C:\\Docs\\Guide.md',
      fileName: 'Guide.md',
    };

    expect(hasFile(file)).toBe(true);
    expect(hasFile(untitledLocation(1, 'Untitled-1.md'))).toBe(false);
    expect(hasFile(viewLocation('dashboard', 'Dashboard'))).toBe(false);
  });

  it('gives the id of a protected note only for the section that holds it', () => {
    const note = protectedNoteLocation('e:\\journal', 'a'.repeat(32), 'Bank details');

    expect(protectedNoteIdOf(note, 'e:\\journal')).toBe('a'.repeat(32));
    expect(protectedNoteIdOf(note, 'e:\\jour')).toBeUndefined();
    expect(protectedNoteIdOf(untitledLocation(1, 'Untitled-1.md'), 'e:\\journal')).toBeUndefined();
  });

  it('tells the key of a protected note from the key of a file', () => {
    const note = protectedNoteLocation('e:\\journal', 'a'.repeat(32), 'Bank details');

    expect(isProtectedNoteKey(note.canonicalKey)).toBe(true);
    expect(isProtectedNoteKey('e:\\journal\\protected notes.md')).toBe(false);
    expect(isProtectedNoteKey(untitledLocation(1, 'Untitled-1.md').canonicalKey)).toBe(false);
  });
});
