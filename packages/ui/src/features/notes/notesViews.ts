import { LazyModule } from '../lazy-panels/LazyModule';

/** The Notes sections and views, loaded once a window shows a Notes workspace. */
export const notesViews = {
  noteTreeSection: new LazyModule(() => import('./NotesSection.svelte').then((module) => module.default)),
  tagsSection: new LazyModule(() => import('./NoteTagsSection.svelte').then((module) => module.default)),
  backlinks: new LazyModule(() => import('./NoteBacklinks.svelte').then((module) => module.default)),
  protectedSection: new LazyModule(() =>
    import('../protected-notes/ProtectedNotesSection.svelte').then((module) => module.default),
  ),
  locationMissing: new LazyModule(() =>
    import('../notes-location/NotesLocationMissing.svelte').then((module) => module.default),
  ),
  moveDialog: new LazyModule(() =>
    import('../notes-location/NotesMoveDialog.svelte').then((module) => module.default),
  ),
};
