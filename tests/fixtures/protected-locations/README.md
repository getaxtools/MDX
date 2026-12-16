# Protected location corpus

`section-spellings.json` holds path spellings that Windows opened as a protected section, as a copy of it set aside during a restore, or as a file inside either. Each one starts at a notes location, and `tests/security/protected-locations-corpus.test.ts` puts a root in front.

Every spelling was checked on NTFS with 8.3 names turned on, against a notes location whose `.mdx-notes` folder held `protected`, `protected.replaced-1` and `protected.restoring-1`, each with `notes\a.mdxp`. Some locations had sibling folders sharing the start of these names, so Windows gave them hashed short names such as `MD5917~1`, `PRCF0D~1`, `PRF28C~1.REP` and `PR9364~1.RES` instead of `MDX-NO~1`, `PROTEC~1`, `PROTEC~1.REP` and `PROTEC~1.RES`.

- `opensTheSection` - spellings that open the section after a plain drive folder, with the same full path under `\\.\` and under a share such as `\\server\share\`.
- `opensASetAsideCopy` - the same for `protected.replaced-1` and `protected.restoring-1`.
- `opensWithoutNormalizing` - spellings of either that also open under `\\?\` and `\\?\UNC\server\share\`, where Windows leaves the path as written: only `\`, no `.` or `..` parts and no trailing dots or spaces.

The spellings mix letter case, `\` and `/`, `.`, `..` after a plain folder or one named only with dots and spaces, trailing dots and spaces, short names and the stream suffixes `::$INDEX_ALLOCATION` and `:$I30:$INDEX_ALLOCATION` in either case, and `:$I30` before a further part.

Short names with a higher number, copies other than `-1` and ordinary paths outside the section are covered by `packages/core/src/protected-notes/protectedLocations.property.test.ts` instead.

Add a spelling whenever a new way into the section is found, after checking it opens the section on disk.
