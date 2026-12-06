import type { InMemoryProtectedNotes } from '@mdx/platform';
import type { SeededProtectedSection } from './HarnessSeed';

/** Sets up each section as an earlier session left it: its notes saved, locked or not, remembered or not. */
export async function seedProtectedSections(
  protectedNotes: InMemoryProtectedNotes,
  sections: readonly SeededProtectedSection[],
): Promise<void> {
  for (const { location, password, notes, isUnlocked, isRememberedOnThisPc } of sections) {
    await protectedNotes.setUp(location, password);
    for (const { title, text } of notes) {
      const noteId = await protectedNotes.create(location, { title, folder: '' });
      await protectedNotes.save(location, { noteId, text, encoding: 'utf-8', hasByteOrderMark: false });
    }
    if (isRememberedOnThisPc) {
      await protectedNotes.lock(location);
      await protectedNotes.unlock(location, password, true);
    }
    if (!isUnlocked) await protectedNotes.lock(location);
  }
}
