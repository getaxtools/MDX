import type { IgnoreEntry } from '@mdx/core';
import type { DocumentLocation } from '@mdx/platform';
import type { InjectionChecker, ProjectFile, ProjectFileSummary } from '../prompt-injection/InjectionChecker';
import type { ProjectTextReader } from './activeChangeFindings';
import { fullPathOf } from './specProjectTree';

const CHECKED_FILE = /\.(?:md|markdown|mdc)$/i;

/** The documents of one scanned folder: its spec documents and agent instruction files. */
export interface ScannedDocuments {
  readonly root: DocumentLocation;
  /** Relative to the folder, with `/` between parts. */
  readonly paths: readonly string[];
  /** Reads a file of the scan; one the scan read already is not read again. */
  readonly readText: ProjectTextReader;
}

export interface SpecProjectChecksDependencies {
  /** A checker of its own, so a project check never cancels the check of the shown document. */
  readonly checker: Pick<InjectionChecker, 'checkDocuments' | 'cancel'>;
  readonly ignoreEntries: () => readonly IgnoreEntry[];
  readonly onChange: () => void;
}

/** A file that cannot be read fails its check, so it is never shown as clean. */
async function readCheckedText(readText: ProjectTextReader, path: string): Promise<string> {
  const text = await readText(path);
  if (text === undefined) throw new Error(`The file could not be read: ${path}`);
  return text;
}

/** The documents agents read in a scan, by their canonical path, which keys their ignore entries. */
function checkedFilesOf(
  documents: ScannedDocuments,
): { readonly file: ProjectFile; readonly displayPath: string }[] {
  const { root, paths, readText } = documents;
  const isCaseFolded = root.canonicalKey !== root.displayPath;
  return paths
    .filter((path) => CHECKED_FILE.test(path))
    .map((path) => {
      const displayPath = fullPathOf(root, path);
      const location = isCaseFolded ? displayPath.toLowerCase() : displayPath;
      return {
        displayPath,
        file: { location, readText: () => readCheckedText(readText, path) },
      };
    });
}

/**
 * Checks the spec documents and agent instruction files of the shown projects for prompt injection,
 * one file at a time, and keeps each file's findings for a quiet badge in the sidebar.
 */
export class SpecProjectChecks {
  private summaries: ReadonlyMap<string, ProjectFileSummary> = new Map();
  private latestCheck = 0;

  constructor(private readonly dependencies: SpecProjectChecksDependencies) {}

  /** The findings of each document with any, or that could not be checked, by its full path; empty until a check ends. */
  findings(): ReadonlyMap<string, ProjectFileSummary> {
    return this.summaries;
  }

  /**
   * Checks every document again; a newer check replaces one still running. True when some
   * documents could not be checked; a replaced check gives false.
   */
  async check(scanned: readonly ScannedDocuments[]): Promise<boolean> {
    const { checker, ignoreEntries, onChange } = this.dependencies;
    const checkNumber = (this.latestCheck += 1);
    const files = scanned.flatMap(checkedFilesOf);
    let results: readonly ProjectFileSummary[] | undefined;
    try {
      results = await checker.checkDocuments(
        files.map(({ file }) => file),
        { ignoreEntries: ignoreEntries() },
      );
    } catch {
      if (checkNumber !== this.latestCheck) return false;
      this.summaries = new Map();
      onChange();
      return true;
    }
    if (!results || checkNumber !== this.latestCheck) return false;
    const displayPathByLocation = new Map(files.map(({ file, displayPath }) => [file.location, displayPath]));
    this.summaries = new Map(
      results
        .filter((summary) => summary.findingCount > 0 || summary.checkFailed)
        .map((summary) => [displayPathByLocation.get(summary.location) ?? summary.location, summary]),
    );
    onChange();
    return results.some((summary) => summary.checkFailed);
  }

  clear(): void {
    this.latestCheck += 1;
    this.dependencies.checker.cancel();
    if (this.summaries.size === 0) return;
    this.summaries = new Map();
    this.dependencies.onChange();
  }
}
