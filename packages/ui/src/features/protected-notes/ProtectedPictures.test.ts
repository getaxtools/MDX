import { ViewerSession, WorkspaceKindsState, workspaceKindsFor } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryAttachments,
  InMemoryDocumentFiles,
  InMemoryDocumentRequests,
  InMemoryNoteFiles,
  InMemoryNotesLocations,
  InMemoryProtectedNotes,
  InMemorySpecProjects,
  InMemoryWorkspaceStore,
  ProtectedNotesError,
  protectedNoteLocation,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from '../viewer/ViewerController';
import { ProtectedPictures } from './ProtectedPictures';
import { MAX_KEPT_PICTURE_BYTES } from './ProtectedPictureUrls';
import { untilKindCodeIsBuilt } from '../viewer/kindCodeTestWait';

const ALL_KINDS_BUILT = workspaceKindsFor({ allowsPlannedKindPreview: true });
const JOURNAL = 'E:\\Journal';
const OTHER_NOTES = 'E:\\Other';
const PASSWORD = 'correct horse battery';
const PASTED_AT = new Date(2026, 10, 27, 21, 5, 9);
const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** More addresses than that mean pictures are opened and revoked in a loop, which ends the loop. */
const MOST_ADDRESSES_A_TEST_NEEDS = 20;
const TEXT_BYTES = new TextEncoder().encode('not a picture');

async function editingBankDetails() {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(JOURNAL, PASSWORD);
  const noteId = await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
  await protectedNotes.save(JOURNAL, {
    noteId,
    text: '# Bank details',
    encoding: 'utf-8',
    hasByteOrderMark: false,
  });
  await protectedNotes.lock(JOURNAL);
  const attachments = new InMemoryAttachments();
  const createdPictures: Blob[] = [];
  const revokedUrls: string[] = [];
  const objectUrls = {
    create: (picture: Blob) => {
      if (createdPictures.length >= MOST_ADDRESSES_A_TEST_NEEDS) throw new Error('too many addresses');
      return `blob:picture-${String(createdPictures.push(picture))}`;
    },
    revoke: (url: string) => void revokedUrls.push(url),
  };
  let nextId = 0;
  const session = new ViewerSession({
    documentFiles: new InMemoryDocumentFiles(),
    appState: new InMemoryAppState(),
    workspaceStore: new InMemoryWorkspaceStore(),
    kindRegistry: ALL_KINDS_BUILT,
    now: () => 1_000,
    createId: () => `workspace-${String((nextId += 1))}`,
  });
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests(),
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    notesLocations: new InMemoryNotesLocations(),
    noteFiles: new InMemoryNoteFiles(),
    protectedNotes,
    specProjects: new InMemorySpecProjects(),
    attachments,
    objectUrls,
    now: () => PASTED_AT,
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  session.updateWorkspaceKinds(() =>
    WorkspaceKindsState.fromSaved(
      { enabledKindIds: ['markdownViewer', 'notes', 'specViewer'], activeKindId: 'markdownViewer' },
      ALL_KINDS_BUILT,
    ),
  );
  const snapshot = () => {
    if (!latest) throw new Error('no snapshot published');
    return latest;
  };
  await controller.execute({
    kind: 'createWorkspace',
    name: 'Journal',
    kindId: 'notes',
    notesLocationPath: JOURNAL,
  });
  await untilKindCodeIsBuilt(() => snapshot().protectedNotes !== undefined);
  await controller.execute({ kind: 'unlockProtectedSection', password: PASSWORD, shouldRemember: false });
  await controller.execute({ kind: 'openProtectedNote', noteId });
  await vi.waitFor(() => expect(snapshot().activeDocument?.source).toBe('# Bank details'));
  await controller.execute({ kind: 'toggleEditing' });
  const sealedPictureNames = async () =>
    (await protectedNotes.list(JOURNAL))
      .filter((summary) => summary.kind === 'attachment')
      .map((summary) => `${summary.folder}/${summary.title}`);
  return {
    controller,
    session,
    protectedNotes,
    attachments,
    noteId,
    snapshot,
    sealedPictureNames,
    createdPictures,
    revokedUrls,
  };
}

describe('pictures added to a protected note', () => {
  it('pasted image: no image file appears outside the section, and the link points inside it', async () => {
    const { controller, attachments, sealedPictureNames } = await editingBankDetails();

    const link = await controller.pastePicture(PNG_BYTES);

    expect(link).toBe('![image 2026 11 27 21 05 09](Attachments/image%202026-11-27%2021-05-09.png)');
    expect(await sealedPictureNames()).toEqual(['Attachments/image 2026-11-27 21-05-09.png']);
    expect(attachments.saved).toEqual([]);
  });

  it('pasted image: the image shows in the note from an address that lives only in memory', async () => {
    const { controller, snapshot, createdPictures } = await editingBankDetails();
    const link = await controller.pastePicture(PNG_BYTES);
    const canonicalKey = snapshot().activeDocument?.canonicalKey ?? '';

    controller.updateEditedText(canonicalKey, `# Bank details\n\n${link ?? ''}`);
    await controller.execute({ kind: 'toggleEditing' });

    await vi.waitFor(() => expect(snapshot().activeDocument?.html).toContain('src="blob:picture-1"'));
    expect(createdPictures[0]?.type).toBe('image/png');
  });

  it('seals a dropped picture into the section and links it where it was dropped', async () => {
    const { protectedNotes, attachments, snapshot, sealedPictureNames } = await editingBankDetails();
    protectedNotes.droppedPictures.set('C:\\Pictures\\scan.png', PNG_BYTES);

    attachments.drop({ paths: ['C:\\Pictures\\scan.png'], x: 4, y: 8 });

    await vi.waitFor(() =>
      expect(snapshot().editorRequest).toMatchObject({
        kind: 'insertPictureLinks',
        links: ['![scan](Attachments/scan.png)'],
        point: { x: 4, y: 8 },
      }),
    );
    expect(await sealedPictureNames()).toEqual(['Attachments/scan.png']);
    expect(attachments.saved).toEqual([]);
  });

  it('names a picture that is not a picture and adds the others of the same drop', async () => {
    const { protectedNotes, attachments, snapshot, sealedPictureNames } = await editingBankDetails();
    protectedNotes.droppedPictures.set('C:\\Pictures\\notes.png', TEXT_BYTES);
    protectedNotes.droppedPictures.set('C:\\Pictures\\scan.png', PNG_BYTES);

    attachments.drop({ paths: ['C:\\Pictures\\notes.png', 'C:\\Pictures\\scan.png'], x: 0, y: 0 });

    await vi.waitFor(() =>
      expect(snapshot().editorRequest).toMatchObject({ links: ['![scan](Attachments/scan.png)'] }),
    );
    expect(snapshot().notice).toBe('notes.png is not a picture MDX can add.');
    expect(await sealedPictureNames()).toEqual(['Attachments/scan.png']);
  });

  it('says a pasted picture larger than the preview shows was not added', async () => {
    const { controller, protectedNotes, snapshot } = await editingBankDetails();
    vi.spyOn(protectedNotes, 'addPastedAttachment').mockRejectedValue(new ProtectedNotesError('tooLarge'));

    const link = await controller.pastePicture(PNG_BYTES);

    expect(link).toBeUndefined();
    expect(snapshot().notice).toBe(
      'image 2026-11-27 21-05-09.png is larger than 20 MB, the largest picture the preview shows, so it was not added.',
    );
  });

  it('says a picture could not be added when the section refuses it for another reason', async () => {
    const { controller, protectedNotes, snapshot } = await editingBankDetails();
    vi.spyOn(protectedNotes, 'addPastedAttachment').mockRejectedValue(new ProtectedNotesError('locked'));

    expect(await controller.pastePicture(PNG_BYTES)).toBeUndefined();

    expect(snapshot().notice).toBe(
      'image 2026-11-27 21-05-09.png could not be added to the protected notes.',
    );
  });

  it('names no picture that fails to be added after the section locked', async () => {
    const { controller, protectedNotes, snapshot } = await editingBankDetails();
    let fail: (() => void) | undefined;
    vi.spyOn(protectedNotes, 'addPastedAttachment').mockImplementationOnce(
      () => new Promise((_resolve, reject) => (fail = () => reject(new ProtectedNotesError('tooLarge')))),
    );
    const pasting = controller.pastePicture(PNG_BYTES);
    await vi.waitFor(() => expect(fail).toBeDefined());
    await controller.execute({ kind: 'lockProtectedNotes' });

    fail?.();
    await pasting;

    expect(snapshot().notice).toBe(
      'Something being done with a protected note ended after it was closed. Check that it did what you wanted.',
    );
  });

  it('adds no picture to a note that is no longer in the section', async () => {
    const { controller, protectedNotes, noteId, snapshot, sealedPictureNames } = await editingBankDetails();
    await protectedNotes.moveOut(JOURNAL, { noteId, intoFolder: JOURNAL, isConfirmed: true });

    expect(await controller.pastePicture(PNG_BYTES)).toBeUndefined();

    expect(snapshot().notice).toBe(
      'The picture was not added because this protected note is no longer in the section.',
    );
    expect(await sealedPictureNames()).toEqual([]);
  });

  it('adds no picture while its section is not the shown, unlocked one', async () => {
    const protectedNotes = new InMemoryProtectedNotes();
    const showNotice = vi.fn();
    const pictures = new ProtectedPictures({
      protectedNotes,
      changeableSection: () => ({ path: OTHER_NOTES, key: 'e:\\other' }),
      showNotice,
      noticesFromNow: () => showNotice,
      now: () => PASTED_AT,
      onSealed: vi.fn(),
    });
    const note = protectedNoteLocation('e:\\journal', 'a'.repeat(32), 'Bank details');
    const addPasted = vi.spyOn(protectedNotes, 'addPastedAttachment');

    expect(await pictures.pastePicture(note, PNG_BYTES)).toBeUndefined();

    expect(showNotice).toHaveBeenCalledWith('protectedNotes.attachments.sectionNotShown');
    expect(addPasted).not.toHaveBeenCalled();
  });

  it('reads the section again once a picture is sealed, so the new picture can be shown', async () => {
    const protectedNotes = new InMemoryProtectedNotes();
    await protectedNotes.setUp(JOURNAL, PASSWORD);
    const noteId = await protectedNotes.create(JOURNAL, { title: 'Bank details', folder: '' });
    const onSealed = vi.fn();
    const pictures = new ProtectedPictures({
      protectedNotes,
      changeableSection: () => ({ path: JOURNAL, key: 'e:\\journal' }),
      showNotice: vi.fn(),
      noticesFromNow: () => vi.fn(),
      now: () => PASTED_AT,
      onSealed,
    });
    const note = protectedNoteLocation('e:\\journal', noteId, 'Bank details');

    await pictures.pastePicture(note, PNG_BYTES);

    expect(onSealed).toHaveBeenCalledTimes(1);
  });

  it('adds nothing to a protected note shown as a preview', async () => {
    const { controller, attachments, snapshot, sealedPictureNames } = await editingBankDetails();
    await controller.execute({ kind: 'toggleEditing' });

    expect(await controller.pastePicture(PNG_BYTES)).toBeUndefined();

    expect(snapshot().notice).toBe('Open the document in the editor to add pictures to it.');
    expect(await sealedPictureNames()).toEqual([]);
    expect(attachments.saved).toEqual([]);
  });
});

describe('a protected picture that opens while the note is edited', () => {
  it('tells the editor its pictures changed', async () => {
    const { controller, snapshot } = await editingBankDetails();
    const link = await controller.pastePicture(PNG_BYTES);
    const canonicalKey = snapshot().activeDocument?.canonicalKey ?? '';
    controller.updateEditedText(canonicalKey, `# Bank details\n\n${link ?? ''}`);
    // Reading the section's list changes the version too, so it is let finish first.
    expect(controller.renderDocumentBlock(canonicalKey, '![none](Attachments/none.png)')).not.toContain(
      'blob:',
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    const before = snapshot().activeDocument?.picturesVersion;
    expect(before).toBeDefined();

    expect(controller.renderDocumentBlock(canonicalKey, link ?? '')).not.toContain('blob:');

    await vi.waitFor(() =>
      expect(controller.renderDocumentBlock(canonicalKey, link ?? '')).toContain('blob:picture-1'),
    );
    expect(snapshot().activeDocument?.picturesVersion).not.toBe(before);
  });
});

describe('large pictures of the protected note on screen', () => {
  it('stay shown, even when they pass the bound together', async () => {
    const { controller, protectedNotes, snapshot, revokedUrls } = await editingBankDetails();
    const first = await controller.pastePicture(PNG_BYTES);
    const second = await controller.pastePicture(PNG_BYTES);
    vi.spyOn(protectedNotes, 'openAttachment').mockImplementation(() =>
      Promise.resolve(new Uint8Array(Math.ceil(MAX_KEPT_PICTURE_BYTES / 2) + 1)),
    );
    const canonicalKey = snapshot().activeDocument?.canonicalKey ?? '';

    controller.updateEditedText(
      canonicalKey,
      `# Bank details

${first ?? ''}

${second ?? ''}`,
    );
    await controller.execute({ kind: 'toggleEditing' });

    await vi.waitFor(() => expect(snapshot().activeDocument?.html).toContain('src="blob:picture-2"'));
    expect(snapshot().activeDocument?.html).toContain('src="blob:picture-1"');
    expect(revokedUrls).toEqual([]);
  });
});

describe('a long protected note', () => {
  it('is still rendered whole only when something asks for its whole HTML', async () => {
    const { controller, snapshot } = await editingBankDetails();
    const canonicalKey = snapshot().activeDocument?.canonicalKey ?? '';

    controller.updateEditedText(canonicalKey, '# Bank details\n\n' + 'A line of text.\n\n'.repeat(5_000));
    await controller.execute({ kind: 'toggleEditing' });

    const shown = await vi.waitFor(() => {
      const document = snapshot().activeDocument;
      expect(document?.sections).toBeDefined();
      return document;
    });
    expect(Object.getOwnPropertyDescriptor(shown, 'html')).toHaveProperty('get', expect.any(Function));
    expect(shown?.picturesVersion).toBeDefined();
  });
});

describe('leaving a protected note by switching workspace', () => {
  async function showingBankDetailsWithItsPicture() {
    const opened = await editingBankDetails();
    const { controller, snapshot } = opened;
    const link = await controller.pastePicture(PNG_BYTES);
    const canonicalKey = snapshot().activeDocument?.canonicalKey ?? '';
    controller.updateEditedText(
      canonicalKey,
      `# Bank details

${link ?? ''}`,
    );
    await controller.execute({ kind: 'saveDocument' });
    return opened;
  }

  it.each([
    ['a Spec viewer workspace is shown', { kind: 'createWorkspace', name: 'Specs', kindId: 'specViewer' }],
    ['the section locks', { kind: 'lockProtectedNotes' }],
  ] as const)('publishes nothing of the note once its tab is gone as %s', async (_when, command) => {
    const { controller, session, snapshot } = await showingBankDetailsWithItsPicture();
    await controller.execute({ kind: 'toggleEditing' });
    await vi.waitFor(() => expect(snapshot().activeDocument?.html).toContain('src="blob:picture-1"'));
    const shownWithoutTheTab: string[] = [];
    controller.subscribe((published) => {
      const tabs = session.currentState().tabStrip.tabs();
      if (tabs.some((tab) => tab.location.canonicalKey.startsWith('protected:'))) return;
      const { canonicalKey = '', html = '' } = published.activeDocument ?? {};
      shownWithoutTheTab.push(`${canonicalKey} ${html}`);
    });

    await controller.execute(command);

    expect(shownWithoutTheTab.length).toBeGreaterThan(0);
    expect(shownWithoutTheTab.filter((shown) => /protected:|blob:picture|Bank details/.test(shown))).toEqual(
      [],
    );
  });

  it('renders nothing of the note when a read of it ends after the switch', async () => {
    const { controller, session, snapshot } = await showingBankDetailsWithItsPicture();
    await controller.execute({ kind: 'toggleEditing' });
    await vi.waitFor(() => expect(snapshot().activeDocument?.html).toContain('src="blob:picture-1"'));
    const otherId = session.workspaces()?.workspaces()[0]?.id ?? '';
    const note = await session.loadActiveDocument();
    let finishRead: () => void = () => undefined;
    const read = vi
      .spyOn(session, 'loadActiveDocument')
      .mockImplementationOnce(() => new Promise((resolve) => (finishRead = () => resolve(note))));
    await controller.execute({ kind: 'setTypography', typography: 'book' });
    await controller.execute({ kind: 'switchWorkspace', workspaceId: otherId });
    const shownAfter: string[] = [];
    controller.subscribe((published) => shownAfter.push(published.activeDocument?.canonicalKey ?? ''));

    finishRead();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(read).toHaveBeenCalled();
    expect(shownAfter.filter((key) => key.startsWith('protected:'))).toEqual([]);
    expect(snapshot().activeDocument?.canonicalKey.startsWith('protected:') ?? false).toBe(false);
  });

  it.each(['preview', 'editor'])(
    'publishes nothing of the note once the other workspace is shown, from the %s',
    async (leftFrom) => {
      const { controller, session, snapshot } = await showingBankDetailsWithItsPicture();
      if (leftFrom === 'preview') await controller.execute({ kind: 'toggleEditing' });
      await vi.waitFor(() => expect(snapshot().activeDocument?.html).toContain('src="blob:picture-1"'));
      const otherId = session.workspaces()?.workspaces()[0]?.id ?? '';
      expect(otherId).not.toBe(session.shownWorkspace()?.id);
      const shownThere: string[] = [];
      controller.subscribe((published) => {
        if (session.shownWorkspace()?.id !== otherId) return;
        const { canonicalKey = '', html = '' } = published.activeDocument ?? {};
        shownThere.push(`${canonicalKey} ${html}`);
      });

      await controller.execute({ kind: 'switchWorkspace', workspaceId: otherId });

      expect(shownThere.length).toBeGreaterThan(0);
      expect(shownThere.filter((shown) => /protected:|blob:picture|Bank details/.test(shown))).toEqual([]);
    },
  );
});
