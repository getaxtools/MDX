import { StateEffect, StateField, type EditorState, type Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { isComposing } from './compositionHold';

/** Pictures the preview's renderer could not show before may show now, so their widgets are drawn again. */
export const picturesChanged = StateEffect.define();

/** Counts those changes; a widget that holds pictures is drawn again when the count it was made with differs. */
export const pictureGeneration = StateField.define<number>({
  create: () => 0,
  update: (generation, transaction) => (changesPictures(transaction) ? generation + 1 : generation),
});

export function changesPictures(transaction: Transaction): boolean {
  return transaction.effects.some((effect) => effect.is(picturesChanged));
}

export function pictureGenerationOf(state: EditorState): number {
  return state.field(pictureGeneration, false) ?? 0;
}

/** Not during a composition, which replacing widgets around the caret would disturb. */
export function redrawPicturesOf(view: EditorView): void {
  if (!isComposing(view)) {
    view.dispatch({ effects: picturesChanged.of(null) });
    return;
  }
  const redrawAfterwards = () =>
    setTimeout(() => {
      if (view.dom.isConnected) redrawPicturesOf(view);
    });
  view.contentDOM.addEventListener('compositionend', redrawAfterwards, { once: true });
}
