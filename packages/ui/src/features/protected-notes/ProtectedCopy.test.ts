import { protectedNoteLocation, type DocumentLocation } from '@mdx/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProtectedCopy } from './ProtectedCopy';

const JOURNAL = { path: 'E:\\Journal', key: 'e:\\journal' };
const BANK_DETAILS = protectedNoteLocation(JOURNAL.key, 'note-1', 'Bank details');
const WORK_NOTE = protectedNoteLocation('e:\\work', 'note-2', 'Salary');
const PLAIN_FILE: DocumentLocation = {
  canonicalKey: 'c:\\docs\\readme.md',
  displayPath: 'C:\\docs\\readme.md',
  fileName: 'readme.md',
};

/** jsdom has no ClipboardEvent or DataTransfer, so the event carries a small stand-in for both. */
class FakeClipboardData {
  private readonly data = new Map<string, string>();
  setData(type: string, text: string): void {
    this.data.set(type, text);
  }
  getData(type: string): string {
    return this.data.get(type) ?? '';
  }
  clearData(): void {
    this.data.clear();
  }
  types(): string[] {
    return [...this.data.keys()];
  }
}

function clipboardEvent(type: 'copy' | 'cut'): { event: ClipboardEvent; clipboardData: FakeClipboardData } {
  const clipboardData = new FakeClipboardData();
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: clipboardData });
  return { event: event as ClipboardEvent, clipboardData };
}

/** What the source editor does on copy and cut: it puts the text on the event and cancels it. */
function handledByTheEditor(event: ClipboardEvent, clipboardData: FakeClipboardData, text: string): void {
  clipboardData.setData('text/plain', text);
  event.preventDefault();
}

function setUp(activeLocation: DocumentLocation | undefined = BANK_DETAILS) {
  const protectedCopies: { location: string; text: string }[] = [];
  const plainCopies: string[] = [];
  const notices: string[] = [];
  let failure: Error | undefined;
  const protectedCopy = new ProtectedCopy({
    activeLocation: () => activeLocation,
    shownSection: () => JOURNAL,
    protectedNotes: {
      copyText: (location, text) => {
        if (failure) return Promise.reject(failure);
        protectedCopies.push({ location, text });
        return Promise.resolve();
      },
    },
    writePlainText: (text) => {
      plainCopies.push(text);
      return Promise.resolve();
    },
    showNotice: (key) => notices.push(key),
  });
  const failWith = (error: Error) => (failure = error);
  return { protectedCopy, protectedCopies, plainCopies, notices, failWith };
}

function selectInBody(text: string): void {
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  document.body.append(paragraph);
  globalThis.getSelection()?.selectAllChildren(paragraph);
}

afterEach(() => {
  globalThis.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

describe('ProtectedCopy', () => {
  it('copies text selected in a protected note through the protected section', async () => {
    const { protectedCopy, protectedCopies } = setUp();
    selectInBody('PIN 4821');
    const { event, clipboardData } = clipboardEvent('copy');

    await protectedCopy.handleClipboardEvent(event);

    expect(protectedCopies).toEqual([{ location: JOURNAL.path, text: 'PIN 4821' }]);
    expect(event.defaultPrevented).toBe(true);
    expect(clipboardData.types()).toEqual([]);
  });

  it('takes the text the source editor put on the event and leaves nothing on it', async () => {
    const { protectedCopy, protectedCopies } = setUp();
    const { event, clipboardData } = clipboardEvent('cut');
    handledByTheEditor(event, clipboardData, 'IBAN DE00 1234');

    await protectedCopy.handleClipboardEvent(event);

    expect(protectedCopies).toEqual([{ location: JOURNAL.path, text: 'IBAN DE00 1234' }]);
    expect(clipboardData.types()).toEqual([]);
  });

  it('copies the selected part of a text box in a protected note', async () => {
    const { protectedCopy, protectedCopies } = setUp();
    const box = document.createElement('input');
    box.value = 'account 4821 savings';
    document.body.append(box);
    box.setSelectionRange(8, 12);
    const { event } = clipboardEvent('copy');

    box.dispatchEvent(event);
    await protectedCopy.handleClipboardEvent(event);

    expect(protectedCopies).toEqual([{ location: JOURNAL.path, text: '4821' }]);
    expect(box.value).toBe('account 4821 savings');
  });

  it('removes the text cut from a text box after copying it', async () => {
    const { protectedCopy, protectedCopies } = setUp();
    const box = document.createElement('input');
    box.value = 'account 4821 savings';
    document.body.append(box);
    box.setSelectionRange(8, 13);
    const typed: string[] = [];
    box.addEventListener('input', () => typed.push(box.value));
    const { event } = clipboardEvent('cut');

    box.dispatchEvent(event);
    await protectedCopy.handleClipboardEvent(event);

    expect(protectedCopies).toEqual([{ location: JOURNAL.path, text: '4821 ' }]);
    expect(typed).toEqual(['account savings']);
  });

  it('leaves a copy from a plain document to the browser', async () => {
    const { protectedCopy, protectedCopies } = setUp(PLAIN_FILE);
    selectInBody('chapter one');
    const { event, clipboardData } = clipboardEvent('copy');
    handledByTheEditor(event, clipboardData, 'chapter one');

    await protectedCopy.handleClipboardEvent(event);

    expect(protectedCopies).toEqual([]);
    expect(clipboardData.getData('text/plain')).toBe('chapter one');
  });

  it('copies nothing from a protected note of a section this window does not show', async () => {
    const { protectedCopy, protectedCopies, notices } = setUp(WORK_NOTE);
    selectInBody('salary 4200');
    const { event, clipboardData } = clipboardEvent('copy');

    await protectedCopy.handleClipboardEvent(event);

    expect(protectedCopies).toEqual([]);
    expect(event.defaultPrevented).toBe(true);
    expect(clipboardData.types()).toEqual([]);
    expect(notices).toEqual(['protectedNotes.copy.failed']);
  });

  it('says so when the protected copy fails', async () => {
    const { protectedCopy, notices, failWith } = setUp();
    failWith(new Error('locked'));
    selectInBody('PIN 4821');
    const { event } = clipboardEvent('copy');

    await protectedCopy.handleClipboardEvent(event);

    expect(notices).toEqual(['protectedNotes.copy.failed']);
  });

  it('keeps the text in a text box when cutting it from a protected note fails', async () => {
    const { protectedCopy, failWith } = setUp();
    failWith(new Error('unavailable'));
    const box = document.createElement('input');
    box.value = 'account 4821 savings';
    document.body.append(box);
    box.setSelectionRange(8, 13);
    const { event } = clipboardEvent('cut');

    box.dispatchEvent(event);
    await protectedCopy.handleClipboardEvent(event);

    expect(box.value).toBe('account 4821 savings');
  });

  it('copies a code block of a protected note through the protected section', async () => {
    const { protectedCopy, protectedCopies, plainCopies } = setUp();

    await protectedCopy.writeText('ssh-key AAAA', BANK_DETAILS);

    expect(protectedCopies).toEqual([{ location: JOURNAL.path, text: 'ssh-key AAAA' }]);
    expect(plainCopies).toEqual([]);
  });

  it('copies a code block of a plain document as plain text', async () => {
    const { protectedCopy, protectedCopies, plainCopies } = setUp(PLAIN_FILE);

    await protectedCopy.writeText('npm install', PLAIN_FILE);

    expect(plainCopies).toEqual(['npm install']);
    expect(protectedCopies).toEqual([]);
  });

  it('reports a failed protected code block copy to the caller as well', async () => {
    const { protectedCopy, notices, failWith } = setUp();
    failWith(new Error('unavailable'));

    const copied = protectedCopy.writeText('ssh-key AAAA', BANK_DETAILS);

    await expect(copied).rejects.toThrow('unavailable');
    expect(notices).toEqual(['protectedNotes.copy.failed']);
  });

  it('copies through the protected section when the menu was opened on a protected note and another tab is now active', async () => {
    const { protectedCopy, protectedCopies, plainCopies } = setUp(PLAIN_FILE);

    await protectedCopy.writeText('PIN 4821', BANK_DETAILS);

    expect(protectedCopies).toEqual([{ location: JOURNAL.path, text: 'PIN 4821' }]);
    expect(plainCopies).toEqual([]);
  });

  it('copies as plain text when the menu was opened on a plain document and a protected note is now active', async () => {
    const { protectedCopy, protectedCopies, plainCopies } = setUp(BANK_DETAILS);

    await protectedCopy.writeText('chapter one', PLAIN_FILE);

    expect(plainCopies).toEqual(['chapter one']);
    expect(protectedCopies).toEqual([]);
  });

  it('ends with the last copy on the clipboard when an earlier copy is slower', async () => {
    const started: { text: string; finish: () => void }[] = [];
    const finished: string[] = [];
    const protectedCopy = new ProtectedCopy({
      activeLocation: () => BANK_DETAILS,
      shownSection: () => JOURNAL,
      protectedNotes: {
        copyText: (_location, text) =>
          new Promise<void>((resolve) => {
            started.push({ text, finish: resolve });
          }).then(() => {
            finished.push(text);
          }),
      },
      writePlainText: () => Promise.resolve(),
      showNotice: () => undefined,
    });

    const first = protectedCopy.writeText('first', BANK_DETAILS);
    const second = protectedCopy.writeText('second', BANK_DETAILS);
    await Promise.resolve();
    const startedBeforeTheFirstFinished = started.map((copy) => copy.text);
    started[0]?.finish();
    await first;
    await Promise.resolve();
    started[1]?.finish();
    await second;

    expect(startedBeforeTheFirstFinished).toEqual(['first']);
    expect(finished).toEqual(['first', 'second']);
  });

  it('keeps the text box as it is when its text changed before the cut was copied', async () => {
    let finishCopy: () => void = () => undefined;
    const protectedCopy = new ProtectedCopy({
      activeLocation: () => BANK_DETAILS,
      shownSection: () => JOURNAL,
      protectedNotes: {
        copyText: () =>
          new Promise<void>((resolve) => {
            finishCopy = resolve;
          }),
      },
      writePlainText: () => Promise.resolve(),
      showNotice: () => undefined,
    });
    const box = document.createElement('input');
    box.value = 'account 4821 savings';
    document.body.append(box);
    box.setSelectionRange(8, 13);
    const { event } = clipboardEvent('cut');

    box.dispatchEvent(event);
    const cut = protectedCopy.handleClipboardEvent(event);
    await Promise.resolve();
    box.value = 'account 4821 savings and more';
    finishCopy();
    await cut;

    expect(box.value).toBe('account 4821 savings and more');
  });

  it('copies the recovery key through the section this window shows', async () => {
    const { protectedCopy, protectedCopies, plainCopies, notices } = setUp(PLAIN_FILE);

    await protectedCopy.copyFromShownSection('ABCD-EFGH-2345');

    expect(protectedCopies).toEqual([{ location: JOURNAL.path, text: 'ABCD-EFGH-2345' }]);
    expect(plainCopies).toEqual([]);
    expect(notices).toEqual([]);
  });

  it('refuses to copy the recovery key when this window shows no protected section', async () => {
    const plainCopies: string[] = [];
    const protectedCopy = new ProtectedCopy({
      activeLocation: () => undefined,
      shownSection: () => undefined,
      protectedNotes: { copyText: () => Promise.resolve() },
      writePlainText: (text) => {
        plainCopies.push(text);
        return Promise.resolve();
      },
      showNotice: () => undefined,
    });

    const copied = protectedCopy.copyFromShownSection('ABCD-EFGH-2345');

    await expect(copied).rejects.toThrow();
    expect(plainCopies).toEqual([]);
  });

  it('refuses a queued recovery key copy once the window shows another protected section', async () => {
    let shownSection = JOURNAL;
    let finishFirstCopy: () => void = () => undefined;
    const protectedCopies: { location: string; text: string }[] = [];
    const protectedCopy = new ProtectedCopy({
      activeLocation: () => BANK_DETAILS,
      shownSection: () => shownSection,
      protectedNotes: {
        copyText: (location, text) => {
          protectedCopies.push({ location, text });
          return protectedCopies.length === 1
            ? new Promise((resolve) => (finishFirstCopy = () => resolve()))
            : Promise.resolve();
        },
      },
      writePlainText: () => Promise.resolve(),
      showNotice: () => undefined,
    });
    const firstCopy = protectedCopy.writeText('account 4821', BANK_DETAILS);
    const keyCopy = protectedCopy.copyFromShownSection('ABCD-EFGH-2345');
    await vi.waitFor(() => expect(protectedCopies).toHaveLength(1));

    shownSection = { path: 'E:\\Work', key: 'e:\\work' };
    finishFirstCopy();
    await firstCopy;

    await expect(keyCopy).rejects.toThrow();
    expect(protectedCopies).toEqual([{ location: JOURNAL.path, text: 'account 4821' }]);
  });

  it('rejects a recovery key copy the section refused, without a notice of its own', async () => {
    const { protectedCopy, plainCopies, notices, failWith } = setUp();
    failWith(new Error('locked'));

    const copied = protectedCopy.copyFromShownSection('ABCD-EFGH-2345');

    await expect(copied).rejects.toThrow('locked');
    expect(plainCopies).toEqual([]);
    expect(notices).toEqual([]);
  });
});
