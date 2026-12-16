import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSourceEditor, type SourceEditor } from '../createSourceEditor';

let editor: SourceEditor | undefined;

interface Copy {
  readonly text: string;
  finish(): Promise<void>;
  fail(): Promise<void>;
}

/** An editor whose copies wait until the test finishes or fails them, as a slow clipboard would. */
function openEditor(
  text: string,
  options: { readonly isReadOnly?: boolean; readonly isFocused?: boolean } = {},
) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const copies: Copy[] = [];
  editor = createSourceEditor({
    parent,
    text,
    label: 'Source',
    phrases: {},
    onChange: vi.fn(),
    ...(options.isReadOnly === undefined ? {} : { isReadOnly: options.isReadOnly }),
    copyText: (copiedText) =>
      new Promise<void>((resolve, reject) => {
        copies.push({
          text: copiedText,
          finish: () => settle(resolve),
          fail: () => settle(() => reject(new Error('locked'))),
        });
      }),
  });
  const view = EditorView.findFromDOM(parent.querySelector<HTMLElement>('.cm-editor') ?? parent);
  if (!view) throw new Error('The editor view was not created');
  if (options.isFocused !== false) view.focus();
  return { view, copies };
}

async function settle(complete: () => void): Promise<void> {
  complete();
  await Promise.resolve();
  await Promise.resolve();
}

function clipboardEvent(type: 'copy' | 'cut') {
  const written = new Map<string, string>();
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      clearData: () => written.clear(),
      setData: (format: string, value: string) => written.set(format, value),
      getData: (format: string) => written.get(format) ?? '',
    },
  });
  return { event, written };
}

function select(view: EditorView, from: number, to: number): void {
  view.dispatch({ selection: EditorSelection.single(from, to) });
}

describe('copying through the editor clipboard writer', () => {
  afterEach(() => {
    editor?.destroy();
    editor = undefined;
    document.body.innerHTML = '';
  });

  it('copies the selection through the writer and leaves nothing on the event', () => {
    const { view, copies } = openEditor('PIN 4821 here');
    select(view, 4, 8);
    const { event, written } = clipboardEvent('copy');

    view.contentDOM.dispatchEvent(event);

    expect(copies.map((copy) => copy.text)).toEqual(['4821']);
    expect(event.defaultPrevented).toBe(true);
    expect([...written.keys()]).toEqual([]);
  });

  it('copies through the writer even when the editor does not have focus', () => {
    const { view, copies } = openEditor('PIN 4821 here', { isFocused: false });
    select(view, 4, 8);
    const { event, written } = clipboardEvent('copy');

    view.contentDOM.dispatchEvent(event);

    expect(copies.map((copy) => copy.text)).toEqual(['4821']);
    expect([...written.keys()]).toEqual([]);
  });

  it('copies the whole line at the caret when nothing is selected', () => {
    const { view, copies } = openEditor('first\nIBAN DE00 1234\nlast');
    view.dispatch({ selection: EditorSelection.cursor('first\nIBAN'.length) });
    const { event } = clipboardEvent('copy');

    view.contentDOM.dispatchEvent(event);

    expect(copies.map((copy) => copy.text)).toEqual(['IBAN DE00 1234']);
  });

  it('removes cut text only once it was copied', async () => {
    const { view, copies } = openEditor('PIN 4821 here');
    select(view, 4, 9);
    const { event } = clipboardEvent('cut');

    view.contentDOM.dispatchEvent(event);
    const beforeTheCopyFinished = view.state.doc.toString();
    await copies[0]?.finish();

    expect(beforeTheCopyFinished).toBe('PIN 4821 here');
    expect(view.state.doc.toString()).toBe('PIN here');
  });

  it('keeps cut text when copying it fails', async () => {
    const { view, copies } = openEditor('PIN 4821 here');
    select(view, 4, 9);
    const { event } = clipboardEvent('cut');

    view.contentDOM.dispatchEvent(event);
    await copies[0]?.fail();

    expect(view.state.doc.toString()).toBe('PIN 4821 here');
  });

  it('keeps cut text when the document changed before the copy finished', async () => {
    const { view, copies } = openEditor('PIN 4821 here');
    select(view, 4, 9);
    const { event } = clipboardEvent('cut');

    view.contentDOM.dispatchEvent(event);
    view.dispatch({ changes: { from: 0, insert: 'My ' } });
    await copies[0]?.finish();

    expect(view.state.doc.toString()).toBe('My PIN 4821 here');
  });

  it('a cut in a read-only editor copies the text and removes none of it', async () => {
    const { view, copies } = openEditor('PIN 4821 here', { isReadOnly: true });
    select(view, 4, 9);
    const { event } = clipboardEvent('cut');

    view.contentDOM.dispatchEvent(event);
    await copies[0]?.finish();

    expect(copies.map((copy) => copy.text)).toEqual(['4821 ']);
    expect(view.state.doc.toString()).toBe('PIN 4821 here');
  });
});
