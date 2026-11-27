# Protected location corpus

`section-spellings.json` holds path spellings that Windows opened as a protected section or as a file inside it. Each one starts at a notes location, so `tests/security/protected-locations-corpus.test.ts` puts a drive folder or the same folder under `\\.\` in front.

Every spelling was checked on NTFS with 8.3 names turned on, against a notes location whose `.mdx-notes\protected` folder held `notes\a.mdxp`. Windows opened each one, after a plain drive folder, as that folder or that file, and gave it the same full path under `\\.\`. Some locations had sibling folders sharing the start of both names, so Windows gave them hashed short names such as `MD5917~1` and `PRCF0D~1` instead of `MDX-NO~1` and `PROTEC~1`.

The spellings mix `.`, `..` after a plain folder or one named only with dots and spaces, trailing dots and spaces, short names and a `::$INDEX_ALLOCATION` stream suffix.

Add a spelling whenever a new way into the section is found, after checking it opens the section on disk.
