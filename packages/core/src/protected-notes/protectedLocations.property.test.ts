import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isInsideNotesAppFolder, isInsideProtectedSection } from './protectedLocations';

const RUNS = 2000;
const SHORT_NAME_LENGTH = 8;
const LONGEST_SHORT_NAME_NUMBER_DIGITS = 6;
const HASHED_SHORT_NAME_KEPT_LETTERS = 2;

const separator = fc.constantFrom('\\', '/', '\\\\', '/\\');
const plainFolderName = fc.stringMatching(/^[A-Za-z0-9_-][A-Za-z0-9 _-]{0,11}$/);

function anyCase(name: string): fc.Arbitrary<string> {
  return fc
    .array(fc.boolean(), { minLength: name.length, maxLength: name.length })
    .map((upper) =>
      Array.from(name, (letter, index) => (upper[index] ? letter.toUpperCase() : letter)).join(''),
    );
}

const trailingDotsAndSpaces = fc.stringMatching(/^[. ]{0,3}$/);
const streamSuffix = fc.constantFrom('', '::$INDEX_ALLOCATION', ':x', ':');

function resolvingSpellingOf(name: string): fc.Arbitrary<string> {
  return fc
    .tuple(anyCase(name), trailingDotsAndSpaces, streamSuffix)
    .map(([cased, trailing, stream]) => cased + trailing + stream);
}

const hexDigit = fc.constantFrom(...Array.from('0123456789ABCDEF'));

/** A short name's number, with every count of digits equally likely. */
const shortNameNumber = fc
  .integer({ min: 1, max: LONGEST_SHORT_NAME_NUMBER_DIGITS })
  .chain((digits) => fc.integer({ min: digits === 1 ? 1 : 10 ** (digits - 1), max: 10 ** digits - 1 }))
  .map(String);

/** A short name built by the 8.3 rule: the start of the name or its first letters and a hash, cut by the number. */
function shortNameOf(longName: string): fc.Arbitrary<string> {
  return fc.tuple(shortNameNumber, fc.boolean(), fc.array(hexDigit)).map(([number, hashed, hash]) => {
    const startLength = SHORT_NAME_LENGTH - '~'.length - number.length;
    const keptLetters = Math.min(startLength, HASHED_SHORT_NAME_KEPT_LETTERS);
    const hashPart = hash
      .join('')
      .padEnd(startLength - keptLetters, '0')
      .slice(0, startLength - keptLetters);
    const start = hashed ? longName.slice(0, keptLetters) + hashPart : longName.slice(0, startLength);
    return `${start.toUpperCase()}~${number}`;
  });
}

const appFolderSpelling = fc
  .oneof(fc.constant('.mdx-notes'), shortNameOf('mdx-notes'))
  .chain(resolvingSpellingOf);

const sectionSpelling = fc
  .oneof(
    fc.constant('protected'),
    fc
      .tuple(fc.constantFrom('protected.replaced-', 'protected.restoring-'), fc.nat(9))
      .map(([name, number]) => `${name}${String(number)}`),
    fc
      .tuple(shortNameOf('protected'), fc.constantFrom('', '.RES', '.REP'))
      .map(([name, extension]) => name + extension),
  )
  .chain(resolvingSpellingOf);

const nameThatMayReadAsNothing = fc.constantFrom(' ', '...', '. .');

function folderLeftAgain(name: fc.Arbitrary<string>): fc.Arbitrary<string> {
  return name.map((folder) => `${folder}\\..`);
}

function noiseOf(part: fc.Arbitrary<string>): fc.Arbitrary<string> {
  return fc.array(part, { maxLength: 2 }).map((parts) => parts.map((noise) => `${noise}\\`).join(''));
}

/**
 * Between the two folders, a name such as `...` is read either as nothing or as a folder that `..` leaves again.
 * Windows keeps such a name as a folder, so a path mixing both readings names a folder inside the notes app folder,
 * not the section.
 */
const noiseWhereEmptyNamesVanish = noiseOf(
  fc.oneof(fc.constant('.'), nameThatMayReadAsNothing, folderLeftAgain(plainFolderName)),
);
const noiseWhereEmptyNamesStay = noiseOf(
  fc.oneof(fc.constant('.'), folderLeftAgain(fc.oneof(plainFolderName, nameThatMayReadAsNothing))),
);
const noiseBetweenFolders = fc.oneof(noiseWhereEmptyNamesVanish, noiseWhereEmptyNamesStay);
const noiseBeforeFolders = noiseOf(
  fc.oneof(
    fc.constant('.'),
    nameThatMayReadAsNothing,
    folderLeftAgain(fc.oneof(plainFolderName, nameThatMayReadAsNothing)),
  ),
);

const climbAboveRoot = fc.array(fc.constant('..\\'), { maxLength: 2 }).map((parts) => parts.join(''));

const root = fc.constantFrom(
  'E:\\',
  'e:/',
  'E:',
  '\\\\?\\E:\\',
  '\\\\.\\E:\\',
  '\\\\server\\share\\',
  '//server/share/',
  '\\\\?\\UNC\\server\\share\\',
  '\\',
  '',
);

function joined(parts: readonly string[], separators: readonly string[]): string {
  return parts.map((part, index) => (index === 0 ? part : (separators[index - 1] ?? '\\') + part)).join('');
}

const sectionPath = fc
  .record({
    root,
    climb: climbAboveRoot,
    parents: fc.array(plainFolderName, { maxLength: 3 }),
    noiseBefore: noiseBeforeFolders,
    appFolder: appFolderSpelling,
    noiseBetween: noiseBetweenFolders,
    section: sectionSpelling,
    tail: fc.array(plainFolderName, { maxLength: 3 }),
    separators: fc.array(separator, { minLength: 8, maxLength: 8 }),
  })
  .map(({ root: start, climb, parents, noiseBefore, appFolder, noiseBetween, section, tail, separators }) => {
    return (
      start +
      climb +
      joined([...parents, noiseBefore + appFolder, noiseBetween + section, ...tail], separators)
    );
  });

/** A share named like the notes app folder, which `..` can never leave. */
const sectionPathOnShare = fc
  .record({
    server: plainFolderName,
    appFolder: appFolderSpelling,
    climb: climbAboveRoot,
    section: sectionSpelling,
    tail: fc.array(plainFolderName, { maxLength: 3 }),
  })
  .map(({ server, appFolder, climb, section, tail }) => {
    return `\\\\${server}\\${appFolder}\\${climb}${[section, ...tail].join('\\')}`;
  });

const pathIntoSection = fc.oneof(sectionPath, sectionPathOnShare);

const NOTES_APP_FOLDER_ANY_RESOLVING_SPELLING = /^\.mdx-notes[. ]*$/i;

/** A folder name one edit away from the notes app folder's name, which no longer resolves to it. */
const nearAppFolderName = fc
  .tuple(
    fc.nat(10),
    fc.constantFrom('delete', 'replace', 'insert'),
    fc.constantFrom(...Array.from('.-_ amnoxz0')),
  )
  .map(([at, edit, letter]) => {
    const name = '.mdx-notes';
    const index = at % (name.length + 1);
    if (edit === 'delete') return name.slice(0, index) + name.slice(index + 1);
    if (edit === 'replace') return name.slice(0, index) + letter + name.slice(index + 1);
    return name.slice(0, index) + letter + name.slice(index);
  })
  .filter((name) => name !== '' && !NOTES_APP_FOLDER_ANY_RESOLVING_SPELLING.test(name));

const shortNameLetters = fc
  .array(fc.constantFrom(...Array.from('0123456789abcdefghijklmnopqrstuvwxyz-')), {
    minLength: SHORT_NAME_LENGTH,
    maxLength: SHORT_NAME_LENGTH,
  })
  .map((letters) => letters.join(''));

/** A name shaped like a short name that the 8.3 rule never gives the notes app folder. */
const notAnAppFolderShortName = fc.oneof(
  fc
    .tuple(fc.integer({ min: 1, max: 'mdx-notes'.length }), shortNameNumber)
    .filter(([startLength, number]) => startLength + '~'.length + number.length !== SHORT_NAME_LENGTH)
    .map(([startLength, number]) => `${'MDX-NOTES'.slice(0, startLength)}~${number}`),
  fc
    .tuple(shortNameNumber, fc.constantFrom(...Array.from('abcdefghijklnopqrstuvwxyz')), shortNameLetters)
    .map(([number, first, letters]) => {
      const start = first + letters.slice(0, SHORT_NAME_LENGTH - '~'.length - number.length - 1);
      return `${start.toUpperCase()}~${number}`;
    }),
  fc
    .tuple(shortNameNumber, shortNameLetters, fc.nat(), fc.constantFrom(...Array.from('ghxz-')))
    .map(([number, letters, at, notHex]) => {
      const startLength = SHORT_NAME_LENGTH - '~'.length - number.length;
      const hashLength = startLength - HASHED_SHORT_NAME_KEPT_LETTERS;
      const index = at % Math.max(hashLength, 1);
      const hash = letters.slice(0, index) + notHex + letters.slice(index + 1, hashLength);
      return { start: `md${hash}`, number, hashLength };
    })
    .filter(({ start, hashLength }) => hashLength > 0 && start !== 'mdx-notes'.slice(0, start.length))
    .map(({ start, number }) => `${start.toUpperCase()}~${number}`),
);

const ordinaryPart = fc
  .oneof(
    plainFolderName,
    nearAppFolderName,
    notAnAppFolderShortName,
    shortNameOf('protected'),
    fc.constantFrom('.', '..', 'protected', 'notes'),
  )
  .chain(resolvingSpellingOf);

const ordinaryPath = fc
  .tuple(root, fc.array(ordinaryPart, { maxLength: 6 }))
  .map(([start, parts]) => start + parts.join('\\'));

describe('protected locations, for any path', () => {
  it('any spelling that may reach the section, and anything below it, is inside the section and the notes app folder', () => {
    fc.assert(
      fc.property(pathIntoSection, (path) => {
        expect(isInsideProtectedSection(path)).toBe(true);
        expect(isInsideNotesAppFolder(path)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it('a path that never names the notes app folder is outside the section and the notes app folder', () => {
    fc.assert(
      fc.property(ordinaryPath, (path) => {
        expect(isInsideProtectedSection(path)).toBe(false);
        expect(isInsideNotesAppFolder(path)).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });
});
