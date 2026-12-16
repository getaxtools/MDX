import {
  ProtectedNotesError,
  type ProtectedNotesFailure,
  type ProtectedNoteSummary,
  type ProtectedNotesPort,
} from '@mdx/platform';
import { matchesQuery } from '../search/matchesQuery';

const UNREADABLE_TEXT_FAILURES: ReadonlySet<ProtectedNotesFailure> = new Set([
  'tampered',
  'notFound',
  'tooLarge',
  'unsupportedVersion',
]);

/**
 * The notes of an unlocked protected section whose title and text hold every word of the query.
 * It only lists and opens notes, one at a time, and keeps no index, cache or log of the query or the text.
 */
export async function searchProtectedNotes(
  section: Pick<ProtectedNotesPort, 'list' | 'open'>,
  location: string,
  query: string,
): Promise<ProtectedNoteSummary[]> {
  if (query.trim() === '') return [];
  const notes = (await section.list(location)).filter((summary) => summary.kind === 'note');
  const found: ProtectedNoteSummary[] = [];
  for (const note of notes) {
    if (await isMatchingNote(section, location, { note, query })) found.push(note);
  }
  return found;
}

async function isMatchingNote(
  section: Pick<ProtectedNotesPort, 'open'>,
  location: string,
  { note, query }: { note: ProtectedNoteSummary; query: string },
): Promise<boolean> {
  if (matchesQuery(query, note.title)) return true;
  const text = await readableTextOf(section, location, note.noteId);
  return text !== undefined && matchesQuery(query, `${note.title}\n${text}`);
}

async function readableTextOf(
  section: Pick<ProtectedNotesPort, 'open'>,
  location: string,
  noteId: string,
): Promise<string | undefined> {
  try {
    return (await section.open(location, noteId)).text;
  } catch (error) {
    if (error instanceof ProtectedNotesError && UNREADABLE_TEXT_FAILURES.has(error.failure)) return undefined;
    throw error;
  }
}
