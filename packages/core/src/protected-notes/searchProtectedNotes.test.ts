import { InMemoryProtectedNotes, ProtectedNotesError, type ProtectedNotesPort } from '@mdx/platform';
import { describe, expect, it } from 'vitest';
import { searchProtectedNotes } from './searchProtectedNotes';

const LOCATION = 'D:\\Notes';
const PASSWORD = 'correct horse battery staple';

async function unlockedSectionWith(notes: readonly { title: string; text: string }[]) {
  const section = new InMemoryProtectedNotes();
  await section.setUp(LOCATION, PASSWORD);
  for (const { title, text } of notes) {
    const noteId = await section.create(LOCATION, { title, folder: '' });
    await section.save(LOCATION, { noteId, text, encoding: 'utf-8', hasByteOrderMark: false });
  }
  return section;
}

function recordingCalls(section: ProtectedNotesPort) {
  const calls: string[] = [];
  const recorded = new Proxy(section, {
    get(target, name, receiver) {
      const value: unknown = Reflect.get(target, name, receiver);
      if (typeof value !== 'function') return value;
      return (...values: unknown[]) => {
        calls.push(String(name));
        return Reflect.apply(value, target, values) as unknown;
      };
    },
  });
  return { recorded, calls };
}

function titlesOf(found: readonly { title: string }[]) {
  return found.map((note) => note.title);
}

describe('searchProtectedNotes', () => {
  it('search finds a protected note', async () => {
    const section = await unlockedSectionWith([
      { title: 'Contract', text: 'The salary is reviewed each spring.' },
      { title: 'Shopping', text: 'Bread and milk.' },
    ]);

    const found = await searchProtectedNotes(section, LOCATION, 'salary');

    expect(titlesOf(found)).toEqual(['Contract']);
  });

  it('only lists and opens notes, keeping nothing of the query or the text', async () => {
    const section = await unlockedSectionWith([{ title: 'Contract', text: 'salary' }]);
    const { recorded, calls } = recordingCalls(section);

    await searchProtectedNotes(recorded, LOCATION, 'salary');

    expect(new Set(calls)).toEqual(new Set(['list', 'open']));
  });

  it('finds a note by its title or by every word of the query across title and text', async () => {
    const section = await unlockedSectionWith([
      { title: 'Salary review', text: 'Notes from the meeting.' },
      { title: 'Bank', text: 'Café account opened in spring.' },
      { title: 'Plans', text: 'Spring holiday.' },
    ]);

    const byTitle = await searchProtectedNotes(section, LOCATION, 'SALARY');
    const byEveryWord = await searchProtectedNotes(section, LOCATION, 'bank cafe spring');

    expect(titlesOf(byTitle)).toEqual(['Salary review']);
    expect(titlesOf(byEveryWord)).toEqual(['Bank']);
  });

  it('finds nothing for a query of no words', async () => {
    const section = await unlockedSectionWith([{ title: 'Contract', text: 'salary' }]);

    const found = await searchProtectedNotes(section, LOCATION, '   ');

    expect(found).toEqual([]);
  });

  it('leaves attachments out of the results', async () => {
    const section = await unlockedSectionWith([{ title: 'Contract', text: 'salary' }]);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await section.addPastedAttachment(LOCATION, { name: 'salary.png', bytes: png });

    const found = await searchProtectedNotes(section, LOCATION, 'salary');

    expect(titlesOf(found)).toEqual(['Contract']);
  });

  it.each(['tampered', 'notFound', 'tooLarge', 'unsupportedVersion'] as const)(
    'finds a note whose text fails to open as %s by its title only',
    async (failure) => {
      const section = await unlockedSectionWith([
        { title: 'Salary', text: 'salary' },
        { title: 'Contract', text: 'salary' },
      ]);
      const unreadable: Pick<ProtectedNotesPort, 'list' | 'open'> = {
        list: (location) => section.list(location),
        open: () => Promise.reject(new ProtectedNotesError(failure)),
      };

      const found = await searchProtectedNotes(unreadable, LOCATION, 'salary');

      expect(titlesOf(found)).toEqual(['Salary']);
    },
  );

  it('stops with the failure when the section locks during the search', async () => {
    const section = await unlockedSectionWith([{ title: 'Contract', text: 'salary' }]);
    const locking: Pick<ProtectedNotesPort, 'list' | 'open'> = {
      list: (location) => section.list(location),
      open: () => Promise.reject(new ProtectedNotesError('locked')),
    };

    const searching = searchProtectedNotes(locking, LOCATION, 'salary');

    await expect(searching).rejects.toEqual(new ProtectedNotesError('locked'));
  });
});
