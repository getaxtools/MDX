import { searchProtectedNotes } from '@mdx/core';
import type { MessageKey } from '@mdx/i18n';
import { ProtectedNotesError, type ProtectedNotesPort } from '@mdx/platform';

interface SearchedSection {
  readonly path: string;
  readonly key: string;
}

export interface ProtectedNoteSearchDependencies {
  readonly protectedNotes: Pick<ProtectedNotesPort, 'list' | 'open'>;
  /** The shown section while it is unlocked and its notes are shown. */
  readonly changeableSection: () => SearchedSection | undefined;
  readonly showNotice: (key: MessageKey) => void;
  readonly onChange: () => void;
}

class SupersededSearch extends Error {}

function isLockedMeanwhile(error: unknown): boolean {
  return error instanceof ProtectedNotesError && error.failure === 'locked';
}

/** Searches the notes of the shown unlocked section, keeping the query and the matches in memory only. */
export class ProtectedNoteSearch {
  private currentQuery = '';
  private foundNoteIds: ReadonlySet<string> | undefined;
  private generation = 0;

  constructor(private readonly dependencies: ProtectedNoteSearchDependencies) {}

  query(): string {
    return this.currentQuery;
  }

  /** The ids of the matching notes; undefined while the search is still under way. */
  foundIds(): ReadonlySet<string> | undefined {
    return this.foundNoteIds;
  }

  async search(query: string): Promise<void> {
    const generation = this.startNewSearch(query);
    const section = this.dependencies.changeableSection();
    if (query.trim() === '' || !section) {
      this.forget();
      this.dependencies.onChange();
      return;
    }
    this.dependencies.onChange();
    try {
      const found = await searchProtectedNotes(this.portFor(generation), section.path, query);
      if (!this.isStillCurrent(generation, section)) return;
      this.foundNoteIds = new Set(found.map((note) => note.noteId));
    } catch (error) {
      if (error instanceof SupersededSearch || !this.isStillCurrent(generation, section)) return;
      this.endFailedSearch(error);
    }
    this.dependencies.onChange();
  }

  /** Drops the query and the matches, and stops a search still under way from reading further notes. */
  forget(): void {
    this.generation += 1;
    this.currentQuery = '';
    this.foundNoteIds = undefined;
  }

  private endFailedSearch(error: unknown): void {
    if (isLockedMeanwhile(error)) {
      this.forget();
      return;
    }
    this.foundNoteIds = new Set();
    this.dependencies.showNotice('protectedNotes.search.failed');
  }

  private startNewSearch(query: string): number {
    this.generation += 1;
    this.currentQuery = query;
    this.foundNoteIds = undefined;
    return this.generation;
  }

  private isStillCurrent(generation: number, section: SearchedSection): boolean {
    return generation === this.generation && this.dependencies.changeableSection()?.key === section.key;
  }

  private portFor(generation: number): Pick<ProtectedNotesPort, 'list' | 'open'> {
    const { protectedNotes } = this.dependencies;
    const refuseWhenSuperseded = () =>
      generation === this.generation ? undefined : Promise.reject(new SupersededSearch());
    return {
      list: (location) => refuseWhenSuperseded() ?? protectedNotes.list(location),
      open: (location, noteId) => refuseWhenSuperseded() ?? protectedNotes.open(location, noteId),
    };
  }
}
