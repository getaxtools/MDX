import {
  type Backlink,
  type LinkUpdatePlan,
  type NoteHeading,
  type NoteChanges,
  type NoteMoveInLocation,
  type NoteSearchResults,
  type NoteSuggestion,
  type NotesIndexPort,
  type NotesIndexStatus,
  type ShownNotesIndex,
  type TagCount,
} from '@mdx/platform';
import type { NoteFilesOnDocuments } from './NoteFilesOnDocuments';
import { planOfLinkUpdates } from './planOfLinkUpdates';
import {
  doesTargetNameNote,
  folderOf,
  foldedText,
  headingsOf,
  noteNameOf,
  proseLines,
  tagsOf,
  wikiLinkTargetsOf,
} from './noteTextFacts';

/** A note of a location, by its path inside it with forward slashes. */
export interface IndexedNote {
  readonly path: string;
  readonly text: string;
}

/**
 * An index of the notes the note files fake holds. It reads the text of the notes whenever it is asked;
 * it knows tags, `tag:` and `path:` words, wiki-link targets written as a name or the end of a path,
 * and plain headings. Aliases, front matter, Markdown links and what is left out of a search are not
 * modelled.
 */
export class NotesIndexOverNoteFiles implements NotesIndexPort {
  private readonly shownByLocationId = new Map<string, ShownNotesIndex>();
  private readonly statusListeners = new Set<(status: NotesIndexStatus) => void>();
  private readonly changeListeners = new Set<(changes: NoteChanges) => void>();

  constructor(private readonly noteFiles: NoteFilesOnDocuments) {}

  showIndex(shown: ShownNotesIndex): Promise<void> {
    this.shownByLocationId.set(shown.locationId, shown);
    const indexed = this.notesOf(shown.locationId).length;
    queueMicrotask(() => {
      const status = {
        locationId: shown.locationId,
        indexed,
        toIndex: indexed,
        isBuilding: false,
        wasRebuilt: false,
        isWatched: true,
      };
      for (const listener of this.statusListeners) listener(status);
    });
    return Promise.resolve();
  }

  hideIndex(): Promise<void> {
    return Promise.resolve();
  }

  clearAll(): Promise<void> {
    this.shownByLocationId.clear();
    return Promise.resolve();
  }

  refreshIndex(): Promise<void> {
    return Promise.resolve();
  }

  onIndexStatus(listener: (status: NotesIndexStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  onNotesChanged(listener: (changes: NoteChanges) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  /** Tells the app, as the index does when it reads a note again, that a note changed on disk. */
  reportChange(notePath: string): void {
    for (const [locationId, { path: locationPath }] of this.shownByLocationId) {
      if (!notePath.toLowerCase().startsWith(`${locationPath.toLowerCase()}\\`)) continue;
      const path = notePath.slice(locationPath.length + 1).replaceAll('\\', '/');
      for (const listener of this.changeListeners)
        listener({ locationId, changes: [{ path, kind: 'changed', sectionHashes: [] }] });
    }
  }

  search(locationId: string, query: string): Promise<NoteSearchResults> {
    const words = query.split(/\s+/).filter((word) => word !== '');
    const tags = filterValues(words, 'tag:');
    const paths = filterValues(words, 'path:');
    const plain = words.filter((word) => !/^(tag|path):/i.test(word)).map(foldedText);
    const hits = this.notesOf(locationId)
      .filter(
        ({ path, text }) => hasAllWords(text, plain) && hasAllTags(text, tags) && hasAllPaths(path, paths),
      )
      .map(({ path, text }) => ({
        path,
        headingPosition: null,
        heading: null,
        matches: [matchingLine(text, plain[0] ?? (tags[0] ? `#${tags[0]}` : ''))],
      }));
    return Promise.resolve({ hits, isIncomplete: false, notSearchedOnlineOnly: 0 });
  }

  backlinks(locationId: string, notePath: string): Promise<Backlink[]> {
    const links = this.notesOf(locationId)
      .filter(({ path }) => path.toLowerCase() !== notePath.toLowerCase())
      .flatMap(({ path, text }) =>
        wikiLinkTargetsOf(text)
          .filter(({ target }) => doesTargetNameNote(target, notePath))
          .map(({ lineNumber, line }) => ({ path, lineNumber, line })),
      );
    return Promise.resolve(links);
  }

  tags(locationId: string): Promise<TagCount[]> {
    const counts = new Map<string, number>();
    for (const { text } of this.notesOf(locationId))
      for (const tag of tagsOf(text)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    const tags = [...counts]
      .map(([tag, notes]) => ({ tag, notes }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
    return Promise.resolve(tags);
  }

  suggestions(locationId: string, typed: string, fromNote: string): Promise<NoteSuggestion[]> {
    const wanted = foldedText(typed);
    const nearness = (path: string) => (folderOf(path) === folderOf(fromNote) ? 0 : 1);
    const suggestions = this.notesOf(locationId)
      .filter(({ path }) => foldedText(noteNameOf(path)).startsWith(wanted))
      .sort((a, b) => nearness(a.path) - nearness(b.path) || a.path.localeCompare(b.path))
      .map(({ path }) => ({ path, name: noteNameOf(path), alias: null }));
    return Promise.resolve(suggestions);
  }

  headings(locationId: string, target: string, fromNote: string): Promise<NoteHeading[]> {
    const notes = this.notesOf(locationId);
    const named =
      target === ''
        ? [fromNote]
        : notes.map(({ path }) => path).filter((path) => doesTargetNameNote(target, path));
    const nearest = named.find((path) => folderOf(path) === folderOf(fromNote)) ?? named[0];
    const note = notes.find(({ path }) => path === nearest);
    return Promise.resolve(note ? headingsOf(note.text) : []);
  }

  planLinkUpdates(locationId: string, moved: NoteMoveInLocation): Promise<LinkUpdatePlan> {
    return Promise.resolve(planOfLinkUpdates(this.notesOf(locationId), moved));
  }

  private notesOf(locationId: string): IndexedNote[] {
    const shown = this.shownByLocationId.get(locationId);
    if (!shown) return [];
    const prefix = `${shown.path.toLowerCase()}\\`;
    const isExcluded = (path: string) =>
      shown.excludedPaths.some((excluded) => path === excluded || path.startsWith(`${excluded}/`));
    return this.noteFiles
      .notePaths()
      .filter((path) => path.toLowerCase().startsWith(prefix))
      .map((path) => ({ path: path.slice(prefix.length).replaceAll('\\', '/'), absolute: path }))
      .filter(({ path }) => !isExcluded(path))
      .map(({ path, absolute }) => ({ path, text: this.noteFiles.textOf(absolute) ?? '' }));
  }
}

function filterValues(words: readonly string[], prefix: string): string[] {
  return words
    .filter((word) => word.toLowerCase().startsWith(prefix))
    .map((word) => word.slice(prefix.length));
}

function hasAllWords(text: string, words: readonly string[]): boolean {
  const folded = foldedText(text);
  return words.every((word) => folded.includes(word));
}

function hasAllTags(text: string, tags: readonly string[]): boolean {
  const own = tagsOf(text).map((tag) => tag.toLowerCase());
  return tags.every((tag) =>
    own.some((have) => have === tag.toLowerCase() || have.startsWith(`${tag.toLowerCase()}/`)),
  );
}

function hasAllPaths(path: string, parts: readonly string[]): boolean {
  return parts.every((part) => foldedText(path).includes(foldedText(part)));
}

function matchingLine(text: string, foldedWord: string) {
  const lines = proseLines(text);
  const found = lines.find(({ line }) => foldedWord !== '' && foldedText(line).includes(foldedWord));
  const { lineNumber, line } = found ?? lines[0] ?? { lineNumber: 1, line: '' };
  const start = foldedText(line).indexOf(foldedWord);
  const hasSameLength = foldedText(line).length === line.length;
  const ranges = found && hasSameLength ? [[start, start + foldedWord.length] as const] : [];
  return { lineNumber, preview: line, ranges };
}
