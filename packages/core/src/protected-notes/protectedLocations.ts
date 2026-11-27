import { isProtectedNoteLocation, type DocumentLocation } from '@mdx/platform';

/** Where a protected section keeps its encrypted files, inside its notes location. */
const APP_FOLDER = '.mdx-notes';
const SECTION_FOLDER = 'protected';

/**
 * Windows also opens these folders under their 8.3 short names, such as `MDX-NO~1` and `PROTEC~1.RES`, or a hashed
 * form such as `MD8D0D~1` and `PR2AFC~1.REP` once several names share a start, one letter shorter from `~10` on.
 */
const APP_FOLDER_SHORT_NAME = /^(mdx-no?|md[0-9a-f]{3,4})~\d+$/;
const SECTION_FOLDER_SHORT_NAME = /^(protec|pr[0-9a-f]{4})~\d+(\..*)?$/;
const DRIVE_RELATIVE_START = /^([a-z]:)(?=[^\\/])/i;
const SHARE_START = /^[\\/]{2}(?![?.][\\/])/;
const SHARE_ROOT_PART_COUNT = 2;

/**
 * A path part read at least as broadly as Windows resolves it: a stream suffix after `:` is cut and trailing dots and
 * spaces are dropped, so `protected.` and `protected::$INDEX_ALLOCATION` name `protected`.
 */
function resolvedPartName(part: string): string {
  return part
    .replace(/:[\s\S]*$/, '')
    .replace(/[. ]+$/, '')
    .toLowerCase();
}

/**
 * Windows keeps a part such as `...` or ` ` as a folder of its own. Reading it as no folder as well is deliberately
 * broader, so a doubtful path stays hidden.
 */
type EmptyNamedPartReading = 'kept' | 'dropped';
const EMPTY_NAMED_PART_READINGS: readonly EmptyNamedPartReading[] = ['kept', 'dropped'];

/** Windows never leaves a share through `..`, so its server and share names stay. */
function rootPartCount(path: string): number {
  return SHARE_START.test(path) ? SHARE_ROOT_PART_COUNT : 0;
}

function resolvedPathParts(path: string, reading: EmptyNamedPartReading): string[] {
  const resolved: string[] = [];
  const rootParts = rootPartCount(path);
  for (const part of path.replace(DRIVE_RELATIVE_START, '$1\\').split(/[\\/]+/)) {
    const name = resolvedPartName(part);
    if (part === '..') {
      if (resolved.length > rootParts) resolved.pop();
    } else if (part !== '' && part !== '.' && (name !== '' || reading === 'kept')) {
      resolved.push(name);
    }
  }
  return resolved;
}

function isAppFolderName(part: string): boolean {
  return part === APP_FOLDER || APP_FOLDER_SHORT_NAME.test(part);
}

/**
 * The section's folder, or a copy of it set aside beside it, such as `protected.replaced-1` or
 * `protected.restoring-1` during a restore; each holds the same encrypted files.
 */
function isSectionFolderName(part: string | undefined): boolean {
  if (part === undefined) return false;
  return (
    part === SECTION_FOLDER || part.startsWith(`${SECTION_FOLDER}.`) || SECTION_FOLDER_SHORT_NAME.test(part)
  );
}

/** Whether a path is a protected section's folder or lies inside one, in any notes location. */
export function isInsideProtectedSection(path: string): boolean {
  return EMPTY_NAMED_PART_READINGS.some((reading) => {
    const parts = resolvedPathParts(path, reading);
    return parts.some((part, index) => isAppFolderName(part) && isSectionFolderName(parts[index + 1]));
  });
}

/** Whether a path is the notes app's own folder or lies inside it, in any notes location. */
export function isInsideNotesAppFolder(path: string): boolean {
  return EMPTY_NAMED_PART_READINGS.some((reading) => resolvedPathParts(path, reading).some(isAppFolderName));
}

/**
 * The one rule every feature asks before it lists, indexes, keeps, exports or prints a document:
 * a protected note, or any file of a protected section, is protected.
 */
export function isProtectedLocation(location: DocumentLocation): boolean {
  return isProtectedNoteLocation(location) || isInsideProtectedSection(location.displayPath);
}

/** The locations a feature may keep or show, in their order. */
export function withoutProtectedLocations<Item>(
  items: readonly Item[],
  locationOf: (item: Item) => DocumentLocation,
): Item[] {
  return items.filter((item) => !isProtectedLocation(locationOf(item)));
}
