export interface DocumentLocation {
  readonly canonicalKey: string;
  readonly displayPath: string;
  readonly fileName: string;
}

const UNTITLED_KEY_PREFIX = 'untitled:';
const WEB_KEY_PREFIX = 'https://';
const VIEW_KEY_PREFIX = 'view:';
const PROTECTED_NOTE_KEY_PREFIX = 'protected:';

export function isSameDocument(first: DocumentLocation, second: DocumentLocation): boolean {
  return first.canonicalKey === second.canonicalKey;
}

/** A document that exists only in memory until the user saves it. */
export function untitledLocation(number: number, fileName: string): DocumentLocation {
  return { canonicalKey: `${UNTITLED_KEY_PREFIX}${String(number)}`, displayPath: fileName, fileName };
}

export function isUntitledLocation(location: DocumentLocation): boolean {
  return location.canonicalKey.startsWith(UNTITLED_KEY_PREFIX);
}

/** A document fetched from a web address, whose key is that address. */
export function isRemoteLocation(location: DocumentLocation): boolean {
  return location.canonicalKey.startsWith(WEB_KEY_PREFIX);
}

/**
 * A tab that shows a view of the app, such as a project dashboard, instead of a document. Its key is
 * not a path, so it is never read, watched, saved or listed in recent files.
 */
export function viewLocation(viewKey: string, title: string): DocumentLocation {
  return { canonicalKey: `${VIEW_KEY_PREFIX}${viewKey}`, displayPath: title, fileName: title };
}

export function isViewLocation(location: DocumentLocation): boolean {
  return location.canonicalKey.startsWith(VIEW_KEY_PREFIX);
}

/**
 * A note of a protected section, open while the section is unlocked. Its key names the section's
 * notes location and the note's random id, never its title or folder; it is not a path, so nothing
 * reads, watches or lists it as a file.
 */
export function protectedNoteLocation(locationKey: string, noteId: string, title: string): DocumentLocation {
  return {
    canonicalKey: `${PROTECTED_NOTE_KEY_PREFIX}${locationKey}|${noteId}`,
    displayPath: title,
    fileName: title,
  };
}

export function isProtectedNoteLocation(location: DocumentLocation): boolean {
  return isProtectedNoteKey(location.canonicalKey);
}

export function isProtectedNoteKey(canonicalKey: string): boolean {
  return canonicalKey.startsWith(PROTECTED_NOTE_KEY_PREFIX);
}

/** Whether a location is a note of the protected section of the notes location with this canonical key. */
export function isProtectedNoteIn(location: DocumentLocation, locationKey: string): boolean {
  return location.canonicalKey.startsWith(`${PROTECTED_NOTE_KEY_PREFIX}${locationKey}|`);
}

/** The id of a note of the protected section of the notes location with this canonical key. */
export function protectedNoteIdOf(location: DocumentLocation, locationKey: string): string | undefined {
  const prefix = `${PROTECTED_NOTE_KEY_PREFIX}${locationKey}|`;
  return location.canonicalKey.startsWith(prefix) ? location.canonicalKey.slice(prefix.length) : undefined;
}

/**
 * Whether a tab shows a plain file on disk, rather than a document not saved yet, a view of the app
 * a protected note or a web document.
 */
export function hasFile(location: DocumentLocation): boolean {
  return (
    !isUntitledLocation(location) &&
    !isViewLocation(location) &&
    !isProtectedNoteLocation(location) &&
    !isRemoteLocation(location)
  );
}
