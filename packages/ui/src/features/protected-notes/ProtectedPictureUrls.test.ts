import { InMemoryProtectedNotes, protectedNoteLocation } from '@mdx/platform';
import { describe, expect, it, vi } from 'vitest';
import { ProtectedPictureUrls } from './ProtectedPictureUrls';

const JOURNAL = { path: 'E:\\Journal', key: 'e:\\journal' };
const PASSWORD = 'correct horse battery';
const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SCAN_LINK = 'Attachments/scan.png';

function fakeObjectUrls() {
  const created: Blob[] = [];
  const revoked: string[] = [];
  return {
    created,
    revoked,
    create: (picture: Blob) => `blob:picture-${String(created.push(picture))}`,
    revoke: (url: string) => void revoked.push(url),
  };
}

async function bankDetailsWithAScan() {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(JOURNAL.path, PASSWORD);
  const noteId = await protectedNotes.create(JOURNAL.path, { title: 'Bank details', folder: '' });
  const scan = await protectedNotes.addPastedAttachment(JOURNAL.path, { name: 'scan.png', bytes: PNG_BYTES });
  const objectUrls = fakeObjectUrls();
  const onChange = vi.fn();
  let shownSection: typeof JOURNAL | undefined = JOURNAL;
  const pictureUrls = new ProtectedPictureUrls({
    protectedNotes,
    changeableSection: () => shownSection,
    objectUrls,
    onChange,
  });
  const note = protectedNoteLocation(JOURNAL.key, noteId, 'Bank details');
  const shownUrl = async (source: string) => {
    await vi.waitFor(() => expect(pictureUrls.urlOf(note, source)).toBeDefined());
    return pictureUrls.urlOf(note, source);
  };
  const hideSection = () => (shownSection = undefined);
  return { protectedNotes, scan, objectUrls, onChange, pictureUrls, note, shownUrl, hideSection };
}

describe('pictures shown in a protected note', () => {
  it('shows a sealed picture from an address that lives only in memory', async () => {
    const { objectUrls, onChange, shownUrl } = await bankDetailsWithAScan();

    const url = await shownUrl(SCAN_LINK);

    expect(url).toBe('blob:picture-1');
    expect(objectUrls.created).toHaveLength(1);
    expect(objectUrls.created[0]?.type).toBe('image/png');
    expect(objectUrls.created[0]?.size).toBe(PNG_BYTES.length);
    expect(onChange).toHaveBeenCalled();
  });

  it('opens each picture once, however often the note is drawn', async () => {
    const { protectedNotes, shownUrl, pictureUrls, note } = await bankDetailsWithAScan();
    const openAttachment = vi.spyOn(protectedNotes, 'openAttachment');

    await shownUrl(SCAN_LINK);
    pictureUrls.urlOf(note, SCAN_LINK);

    expect(openAttachment).toHaveBeenCalledTimes(1);
  });

  it('wipes the decrypted bytes once the picture is shown', async () => {
    const { protectedNotes, shownUrl } = await bankDetailsWithAScan();
    const decrypted = Uint8Array.from(PNG_BYTES);
    vi.spyOn(protectedNotes, 'openAttachment').mockResolvedValue(decrypted);

    await shownUrl(SCAN_LINK);

    expect(decrypted.every((byte) => byte === 0)).toBe(true);
  });

  it('shows nothing for a link that leaves the section or names no picture in it', async () => {
    const { protectedNotes, pictureUrls, note, onChange } = await bankDetailsWithAScan();
    const openAttachment = vi.spyOn(protectedNotes, 'openAttachment');

    for (const source of ['../Attachments/scan.png', 'C:/Pictures/scan.png', 'Attachments/other.png']) {
      pictureUrls.urlOf(note, source);
    }
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());

    expect(pictureUrls.urlOf(note, '../Attachments/scan.png')).toBeUndefined();
    expect(pictureUrls.urlOf(note, 'C:/Pictures/scan.png')).toBeUndefined();
    expect(pictureUrls.urlOf(note, 'Attachments/other.png')).toBeUndefined();
    expect(openAttachment).not.toHaveBeenCalled();
  });

  it('shows no picture for a note of another section, or while the section is locked', async () => {
    const { protectedNotes, pictureUrls, hideSection } = await bankDetailsWithAScan();
    const list = vi.spyOn(protectedNotes, 'list');
    const otherNote = protectedNoteLocation('e:\\other', 'a'.repeat(32), 'Bank details');

    expect(pictureUrls.urlOf(otherNote, SCAN_LINK)).toBeUndefined();
    hideSection();
    expect(pictureUrls.urlOf(otherNote, SCAN_LINK)).toBeUndefined();

    expect(list).not.toHaveBeenCalled();
  });

  it('revokes every address once the section is locked or no longer shown', async () => {
    const { objectUrls, pictureUrls, note, shownUrl } = await bankDetailsWithAScan();
    const url = await shownUrl(SCAN_LINK);

    pictureUrls.forget();

    expect(objectUrls.revoked).toEqual([url]);
    expect(pictureUrls.urlOf(note, SCAN_LINK)).toBeUndefined();
  });

  it('drops a picture that finishes opening after the section was locked, and wipes its bytes', async () => {
    const { protectedNotes, objectUrls, pictureUrls, note } = await bankDetailsWithAScan();
    const decrypted = Uint8Array.from(PNG_BYTES);
    let finishOpening: (bytes: Uint8Array) => void = () => undefined;
    const openAttachment = vi
      .spyOn(protectedNotes, 'openAttachment')
      .mockReturnValue(new Promise((resolve) => (finishOpening = resolve)));
    await vi.waitFor(() => {
      pictureUrls.urlOf(note, SCAN_LINK);
      expect(openAttachment).toHaveBeenCalled();
    });

    pictureUrls.forget();
    finishOpening(decrypted);

    await vi.waitFor(() => expect(decrypted.every((byte) => byte === 0)).toBe(true));
    expect(objectUrls.created).toEqual([]);
  });

  it('does not ask again for a picture the section could not open', async () => {
    const { protectedNotes, pictureUrls, note } = await bankDetailsWithAScan();
    const openAttachment = vi.spyOn(protectedNotes, 'openAttachment').mockRejectedValue(new Error('damaged'));
    await vi.waitFor(() => {
      pictureUrls.urlOf(note, SCAN_LINK);
      expect(openAttachment).toHaveBeenCalled();
    });

    await Promise.resolve();
    pictureUrls.urlOf(note, SCAN_LINK);

    expect(openAttachment).toHaveBeenCalledTimes(1);
  });

  it('shows a picture sealed after the section was listed, once it is listed again', async () => {
    const { protectedNotes, pictureUrls, note, shownUrl } = await bankDetailsWithAScan();
    await shownUrl(SCAN_LINK);
    await protectedNotes.addPastedAttachment(JOURNAL.path, { name: 'receipt.png', bytes: PNG_BYTES });
    expect(pictureUrls.urlOf(note, 'Attachments/receipt.png')).toBeUndefined();

    pictureUrls.relist();

    expect(await shownUrl('Attachments/receipt.png')).toBe('blob:picture-2');
    expect(pictureUrls.urlOf(note, SCAN_LINK)).toBe('blob:picture-1');
  });

  it('changes its version whenever a picture is ready, so the note is drawn again', async () => {
    const { pictureUrls, shownUrl } = await bankDetailsWithAScan();
    const before = pictureUrls.version();

    await shownUrl(SCAN_LINK);

    expect(pictureUrls.version()).not.toBe(before);
  });
});
