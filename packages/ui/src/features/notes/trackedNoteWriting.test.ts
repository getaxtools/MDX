import { describe, expect, it } from 'vitest';

import { trackNoteFileWriting, trackNoteTransferWriting } from './trackedNoteWriting';
import { WritingInFlight } from './WritingInFlight';

function waitingFor<T>(answer: T) {
  let finish: (answer: T) => void = () => undefined;
  const asked = new Promise<T>((resolve) => (finish = resolve));
  return { asked, finish: () => finish(answer) };
}

describe('trackNoteFileWriting', () => {
  it('is not quiet while a note is being created', async () => {
    const writing = new WritingInFlight();
    const creating = waitingFor({ path: 'a.md', location: 'notes' });
    const noteFiles = trackNoteFileWriting({ createNote: () => creating.asked } as never, writing);

    const created = noteFiles.createNote({} as never);
    let isQuiet = false;
    const waited = writing.quiet().then(() => (isQuiet = true));
    await Promise.resolve();
    const wasQuietWhileCreating = isQuiet;
    creating.finish();
    await created;
    await waited;

    expect(wasQuietWhileCreating).toBe(false);
    expect(isQuiet).toBe(true);
  });

  it('gives back what the write resolved with', async () => {
    const writing = new WritingInFlight();
    const noteFiles = trackNoteFileWriting({ emptyTrash: () => Promise.resolve(3) } as never, writing);

    expect(await noteFiles.emptyTrash('notes')).toBe(3);
  });

  it('stays quiet while a folder is being read', async () => {
    const writing = new WritingInFlight();
    const listing = waitingFor({ notes: [], folders: [] });
    const noteFiles = trackNoteFileWriting({ listFolder: () => listing.asked } as never, writing);

    const listed = noteFiles.listFolder('notes');
    let isQuiet = false;
    void writing.quiet().then(() => (isQuiet = true));
    await Promise.resolve();
    const wasQuietWhileReading = isQuiet;
    listing.finish();
    await listed;

    expect(wasQuietWhileReading).toBe(true);
  });

  it('passes every argument through', async () => {
    const writing = new WritingInFlight();
    const moves: unknown[] = [];
    const noteFiles = trackNoteFileWriting(
      {
        moveNote: (move: unknown) => {
          moves.push(move);
          return Promise.resolve({ path: 'moved.md' });
        },
      } as never,
      writing,
    );

    await noteFiles.moveNote({ path: 'a.md', intoFolder: 'b' } as never);

    expect(moves).toEqual([{ path: 'a.md', intoFolder: 'b' }]);
  });
});

describe('trackNoteTransferWriting', () => {
  it('is not quiet while a folder is being imported', async () => {
    const writing = new WritingInFlight();
    const importing = waitingFor({ copied: 0, skipped: [] });
    const noteTransfer = trackNoteTransferWriting({ importFolder: () => importing.asked } as never, writing);

    const imported = noteTransfer.importFolder({} as never, () => undefined);
    let isQuiet = false;
    const waited = writing.quiet().then(() => (isQuiet = true));
    await Promise.resolve();
    const wasQuietWhileImporting = isQuiet;
    importing.finish();
    await imported;
    await waited;

    expect(wasQuietWhileImporting).toBe(false);
    expect(isQuiet).toBe(true);
  });

  it('stays quiet while the reader is being asked for a folder to import from', async () => {
    const writing = new WritingInFlight();
    const asking = waitingFor<string | undefined>('/picked');
    const noteTransfer = trackNoteTransferWriting({ pickImportFolder: () => asking.asked } as never, writing);

    const picked = noteTransfer.pickImportFolder();
    let isQuiet = false;
    void writing.quiet().then(() => (isQuiet = true));
    await Promise.resolve();
    const wasQuietWhileAsking = isQuiet;
    asking.finish();
    await picked;

    expect(wasQuietWhileAsking).toBe(true);
  });

  it('stays quiet while the reader is being asked where to export', async () => {
    const writing = new WritingInFlight();
    const asking = waitingFor({ choice: 'cancelled' as const });
    const noteTransfer = trackNoteTransferWriting({ pickExportFolder: () => asking.asked } as never, writing);

    const picked = noteTransfer.pickExportFolder('notes');
    let isQuiet = false;
    void writing.quiet().then(() => (isQuiet = true));
    await Promise.resolve();
    const wasQuietWhileAsking = isQuiet;
    asking.finish();
    await picked;

    expect(wasQuietWhileAsking).toBe(true);
  });

  it('is not quiet while notes are being exported', async () => {
    const writing = new WritingInFlight();
    const exporting = waitingFor({ outcome: 'exported' as const });
    const noteTransfer = trackNoteTransferWriting({ exportNotes: () => exporting.asked } as never, writing);

    const exported = noteTransfer.exportNotes({} as never);
    let isQuiet = false;
    const waited = writing.quiet().then(() => (isQuiet = true));
    await Promise.resolve();
    const wasQuietWhileExporting = isQuiet;
    exporting.finish();
    await exported;
    await waited;

    expect(wasQuietWhileExporting).toBe(false);
    expect(isQuiet).toBe(true);
  });
});
