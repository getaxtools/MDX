import { Prec, type EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

type ClipboardWriter = (text: string) => Promise<void>;

interface CopiedText {
  readonly text: string;
  readonly ranges: readonly { readonly from: number; readonly to: number }[];
}

/**
 * Copy and cut write the selection, or the caret's whole lines when nothing is selected, through
 * `writeText` instead of the browser's clipboard. Cut text is removed only once it was written,
 * and only if the document has not changed meanwhile, so a failed write loses nothing.
 */
export function clipboardWriter(writeText: ClipboardWriter): Extension {
  const handle = (event: ClipboardEvent, view: EditorView) => writeThrough(event, view, writeText);
  return Prec.high(EditorView.domEventHandlers({ copy: handle, cut: handle }));
}

function writeThrough(event: ClipboardEvent, view: EditorView, writeText: ClipboardWriter): boolean {
  const copied = copiedTextOf(view.state);
  event.preventDefault();
  event.clipboardData?.clearData();
  if (!copied.text) return true;
  const isCut = event.type === 'cut' && !view.state.readOnly;
  const documentAtCut = view.state.doc;
  writeText(copied.text).then(
    () => {
      if (isCut && view.state.doc === documentAtCut)
        view.dispatch({ changes: copied.ranges, scrollIntoView: true, userEvent: 'delete.cut' });
    },
    () => undefined,
  );
  return true;
}

function copiedTextOf(state: EditorState): CopiedText {
  const selected = state.selection.ranges.filter((range) => !range.empty);
  if (selected.length > 0)
    return {
      text: selected.map((range) => state.sliceDoc(range.from, range.to)).join(state.lineBreak),
      ranges: selected,
    };
  const lineNumbers = new Set(state.selection.ranges.map((range) => state.doc.lineAt(range.from).number));
  const lines = [...lineNumbers]
    .sort((first, second) => first - second)
    .map((number) => state.doc.line(number));
  return {
    text: lines.map((line) => line.text).join(state.lineBreak),
    ranges: lines.map((line) => ({ from: line.from, to: Math.min(state.doc.length, line.to + 1) })),
  };
}
