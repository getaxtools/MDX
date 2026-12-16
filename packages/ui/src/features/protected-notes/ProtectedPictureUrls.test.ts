import { InMemoryProtectedNotes, protectedNoteLocation } from '@mdx/platform';
import { describe, expect, it, vi } from 'vitest';
import { ProtectedPictureUrls } from './ProtectedPictureUrls';

const JOURNAL = { path: 'E:\\Journal', key: 'e:\\journal' };
const PASSWORD = 'correct horse battery';
const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SCAN_LINK = 'Attachments/scan.png';
const RECEIPT_LINK = 'Attachments/receipt.png';

/** Creating more addresses than any test needs fails, so a loop of opening and revoking ends. */
const MOST_ADDRESSES_A_TEST_NEEDS = 20;

function fakeObjectUrls() {
  const created: Blob[] = [];
  const revoked: string[] = [];
  return {
    created,
    revoked,
    create: (picture: Blob) => {
      if (created.length >= MOST_ADDRESSES_A_TEST_NEEDS) throw new Error('too many addresses');
      return `blob:picture-${String(created.push(picture))}`;
    },
    revoke: (url: string) => void revoked.push(url),
  };
}

interface SectionOptions {
  readonly maxKeptBytes?: number;
  readonly hasNoShownNote?: boolean;
}

async function bankDetailsWithAScan({ maxKeptBytes, hasNoShownNote = false }: SectionOptions = {}) {
  const protectedNotes = new InMemoryProtectedNotes();
  await protectedNotes.setUp(JOURNAL.path, PASSWORD);
  const noteId = await protectedNotes.create(JOURNAL.path, { title: 'Bank details', folder: '' });
  const scan = await protectedNotes.addPastedAttachment(JOURNAL.path, { name: 'scan.png', bytes: PNG_BYTES });
  const objectUrls = fakeObjectUrls();
  const onChange = vi.fn();
  let shownSection: typeof JOURNAL | undefined = JOURNAL;
  const note = protectedNoteLocation(JOURNAL.key, noteId, 'Bank details');
  let noteOnScreen = note;
  const pictureUrls = new ProtectedPictureUrls({
    protectedNotes,
    changeableSection: () => shownSection,
    shownNoteKey: () => (hasNoShownNote ? undefined : noteOnScreen.canonicalKey),
    objectUrls,
    onChange,
    ...(maxKeptBytes === undefined ? {} : { maxKeptBytes }),
  });
  const showNote = (location: typeof note) => (noteOnScreen = location);
  const shownUrl = async (source: string) => {
    await vi.waitFor(() => expect(pictureUrls.urlOf(note, source)).toBeDefined());
    return pictureUrls.urlOf(note, source);
  };
  const hideSection = () => (shownSection = undefined);
  return { protectedNotes, scan, objectUrls, onChange, pictureUrls, note, shownUrl, showNote, hideSection };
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

/** Bank details and Loan, in one section that holds a scan and a receipt. */
async function bankDetailsAndLoan({
  roomForPictures,
  hasNoShownNote = false,
}: {
  readonly roomForPictures: number;
  readonly hasNoShownNote?: boolean;
}) {
  const section = await bankDetailsWithAScan({
    maxKeptBytes: roomForPictures * PNG_BYTES.length,
    hasNoShownNote,
  });
  await section.protectedNotes.addPastedAttachment(JOURNAL.path, { name: 'receipt.png', bytes: PNG_BYTES });
  const loanId = await section.protectedNotes.create(JOURNAL.path, { title: 'Loan', folder: '' });
  const loan = protectedNoteLocation(JOURNAL.key, loanId, 'Loan');
  const showBankDetails = () => section.showNote(section.note);
  const showLoan = () => section.showNote(loan);
  const shownReceiptUrl = async () => {
    await vi.waitFor(() => expect(section.pictureUrls.urlOf(loan, RECEIPT_LINK)).toBeDefined());
    return section.pictureUrls.urlOf(loan, RECEIPT_LINK);
  };
  return { ...section, loan, showBankDetails, showLoan, shownReceiptUrl };
}

describe('the bound on pictures kept while a section stays unlocked', () => {
  it('revokes the picture of a note no longer on screen once another note needs the room', async () => {
    const { objectUrls, shownUrl, showLoan, shownReceiptUrl } = await bankDetailsAndLoan({
      roomForPictures: 1,
    });
    const scanUrl = await shownUrl(SCAN_LINK);

    showLoan();
    const receiptUrl = await shownReceiptUrl();

    expect(objectUrls.revoked).toEqual([scanUrl]);
    expect(receiptUrl).toBe('blob:picture-2');
  });

  it('revokes no picture of the note on screen, even when they pass the bound together', async () => {
    const { objectUrls, pictureUrls, note, shownUrl } = await bankDetailsAndLoan({ roomForPictures: 1 });

    const scanUrl = await shownUrl(SCAN_LINK);
    const receiptUrl = await shownUrl(RECEIPT_LINK);

    expect(objectUrls.revoked).toEqual([]);
    expect(pictureUrls.urlOf(note, SCAN_LINK)).toBe(scanUrl);
    expect(pictureUrls.urlOf(note, RECEIPT_LINK)).toBe(receiptUrl);
  });

  it('keeps a picture the note on screen shares with a note that was left', async () => {
    const { objectUrls, pictureUrls, loan, shownUrl, showLoan, shownReceiptUrl } = await bankDetailsAndLoan({
      roomForPictures: 1,
    });
    await shownUrl(SCAN_LINK);
    showLoan();
    pictureUrls.urlOf(loan, SCAN_LINK);

    await shownReceiptUrl();

    expect(objectUrls.revoked).toEqual([]);
  });

  it('opens a revoked picture again once its note is back on screen', async () => {
    const { protectedNotes, shownUrl, showBankDetails, showLoan, shownReceiptUrl } = await bankDetailsAndLoan(
      { roomForPictures: 1 },
    );
    await shownUrl(SCAN_LINK);
    showLoan();
    await shownReceiptUrl();
    const openAttachment = vi.spyOn(protectedNotes, 'openAttachment');

    showBankDetails();

    expect(await shownUrl(SCAN_LINK)).toBe('blob:picture-3');
    expect(openAttachment).toHaveBeenCalledTimes(1);
  });

  it('revokes the picture asked for longest ago first', async () => {
    const { protectedNotes, objectUrls, pictureUrls, note, shownUrl, showLoan, loan } =
      await bankDetailsAndLoan({ roomForPictures: 2 });
    const scanUrl = await shownUrl(SCAN_LINK);
    const receiptUrl = await shownUrl(RECEIPT_LINK);
    pictureUrls.urlOf(note, SCAN_LINK);
    await protectedNotes.addPastedAttachment(JOURNAL.path, { name: 'deed.png', bytes: PNG_BYTES });
    pictureUrls.relist();

    showLoan();
    await vi.waitFor(() => expect(pictureUrls.urlOf(loan, 'Attachments/deed.png')).toBeDefined());

    expect(objectUrls.revoked).toEqual([receiptUrl]);
    expect(objectUrls.revoked).not.toContain(scanUrl);
  });

  it('revokes every address left once the section locks, and none a second time', async () => {
    const { objectUrls, pictureUrls, shownUrl, showLoan, shownReceiptUrl } = await bankDetailsAndLoan({
      roomForPictures: 1,
    });
    const scanUrl = await shownUrl(SCAN_LINK);
    showLoan();
    const receiptUrl = await shownReceiptUrl();

    pictureUrls.forget();

    expect(objectUrls.revoked).toEqual([scanUrl, receiptUrl]);
  });

  it('settles after a finite number of addresses when no note is known to be on screen', async () => {
    const { objectUrls, onChange, pictureUrls, note, loan } = await bankDetailsAndLoan({
      roomForPictures: 1,
      hasNoShownNote: true,
    });
    onChange.mockImplementation(() => {
      pictureUrls.urlOf(note, SCAN_LINK);
      pictureUrls.urlOf(loan, RECEIPT_LINK);
    });

    pictureUrls.urlOf(note, SCAN_LINK);
    pictureUrls.urlOf(loan, RECEIPT_LINK);
    await vi.waitFor(() => expect(objectUrls.created.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(objectUrls.created.length).toBeLessThanOrEqual(4);
    expect(objectUrls.revoked.length).toBeLessThanOrEqual(2);
  });

  it('keeps a single picture larger than the bound that a note not on screen asked for', async () => {
    const { objectUrls, onChange, pictureUrls, note, showNote, loan } = await bankDetailsWithAScan({
      maxKeptBytes: 1,
    }).then((section) => ({ ...section, loan: protectedNoteLocation(JOURNAL.key, 'b'.repeat(32), 'Loan') }));
    showNote(loan);
    onChange.mockImplementation(() => pictureUrls.urlOf(note, SCAN_LINK));

    pictureUrls.urlOf(note, SCAN_LINK);
    await vi.waitFor(() => expect(objectUrls.created).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(objectUrls.created).toHaveLength(1);
    expect(objectUrls.revoked.length).toBeLessThanOrEqual(1);
  });
});
