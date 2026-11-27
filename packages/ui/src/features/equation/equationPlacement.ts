import type { EditedLinesBox } from '@mdx/editor';

export interface BoxSize {
  readonly width: number;
  readonly height: number;
}

export interface DialogPlacement {
  readonly top: number;
  readonly left: number;
  /** Set when the dialog is taller than the room beside the edited lines, so it scrolls inside. */
  readonly maxHeight?: number;
}

/** Room between the edited lines and the dialog, and between the dialog and the window's edges. */
const GAP_PX = 8;
/** Without edited lines to avoid, the dialog sits a third of the way down. */
const TOP_FRACTION_WITHOUT_LINES = 3;
/** Shorter than this, a dialog scrolling inside shows too little to work in, so it covers the lines instead. */
const SMALLEST_SHORTENED_HEIGHT_PX = 240;

function clamp(value: number, smallest: number, largest: number): number {
  return Math.min(Math.max(value, smallest), Math.max(smallest, largest));
}

function isOutOfView(lines: EditedLinesBox, window: BoxSize): boolean {
  return lines.bottom <= 0 || lines.top >= window.height;
}

/**
 * Below the edited lines when the dialog fits there, else above them; when it fits on neither side,
 * on the side with more room, shortened to that room so it never covers the lines. When neither side
 * leaves a usable room, it stays inside the window and covers the lines. Lines scrolled out of view
 * are treated as no lines.
 */
export function equationDialogPlacement(
  lines: EditedLinesBox | undefined,
  dialog: BoxSize,
  window: BoxSize,
): DialogPlacement {
  const lowestTop = window.height - dialog.height - GAP_PX;
  const rightmostLeft = window.width - dialog.width - GAP_PX;
  if (!lines || isOutOfView(lines, window)) {
    return {
      top: clamp((window.height - dialog.height) / TOP_FRACTION_WITHOUT_LINES, GAP_PX, lowestTop),
      left: clamp((window.width - dialog.width) / 2, GAP_PX, rightmostLeft),
    };
  }
  const left = clamp(lines.left, GAP_PX, rightmostLeft);
  const below = lines.bottom + GAP_PX;
  const above = lines.top - GAP_PX - dialog.height;
  if (below <= lowestTop) return { top: below, left };
  if (above >= GAP_PX) return { top: above, left };
  const roomBelow = window.height - lines.bottom - 2 * GAP_PX;
  const roomAbove = lines.top - 2 * GAP_PX;
  const isMoreRoomBelow = roomBelow > roomAbove;
  if (Math.max(roomBelow, roomAbove) < SMALLEST_SHORTENED_HEIGHT_PX) {
    return { top: clamp(isMoreRoomBelow ? below : above, GAP_PX, lowestTop), left };
  }
  if (isMoreRoomBelow) return { top: below, left, maxHeight: roomBelow };
  return { top: GAP_PX, left, maxHeight: roomAbove };
}
