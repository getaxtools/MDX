import { describe, expect, it } from 'vitest';
import { equationDialogPlacement } from './equationPlacement';

const WINDOW = { width: 1000, height: 800 };
const DIALOG = { width: 400, height: 300 };

describe('equation dialog placement', () => {
  it('goes below the edited lines when it fits there', () => {
    const placement = equationDialogPlacement({ top: 100, bottom: 124, left: 50 }, DIALOG, WINDOW);

    expect(placement).toEqual({ top: 132, left: 50 });
  });

  it('goes above the edited lines near the bottom of the window', () => {
    const placement = equationDialogPlacement({ top: 600, bottom: 624, left: 50 }, DIALOG, WINDOW);

    expect(placement.top + DIALOG.height).toBeLessThanOrEqual(600);
  });

  it('stays inside the window on the right', () => {
    const placement = equationDialogPlacement({ top: 100, bottom: 124, left: 900 }, DIALOG, WINDOW);

    expect(placement.left).toBe(WINDOW.width - DIALOG.width - 8);
  });

  it('takes the side with more room when it fits on neither, shortened to that room', () => {
    const tall = { width: 400, height: 500 };

    const placement = equationDialogPlacement({ top: 300, bottom: 340, left: 0 }, tall, WINDOW);

    expect(placement).toEqual({ top: 348, left: 8, maxHeight: 444 });
  });

  it('never covers the edited lines when it is taller than the room on either side', () => {
    const tall = { width: 400, height: 500 };
    const lines = { top: 480, bottom: 504, left: 0 };

    const placement = equationDialogPlacement(lines, tall, WINDOW);
    const bottom = placement.top + (placement.maxHeight ?? tall.height);

    expect(placement.top).toBe(8);
    expect(bottom).toBeLessThanOrEqual(lines.top - 8);
  });

  it('covers the edited lines rather than shrink to a sliver when neither side has usable room', () => {
    const window = { width: 1000, height: 740 };
    const tall = { width: 400, height: 510 };

    const placement = equationDialogPlacement({ top: 40, bottom: 700, left: 0 }, tall, window);

    expect(placement).toEqual({ top: 8, left: 8 });
  });

  it('stays inside the window when the edited lines run past both of its edges', () => {
    const window = { width: 1000, height: 740 };
    const tall = { width: 400, height: 510 };

    const placement = equationDialogPlacement({ top: -50, bottom: 760, left: 0 }, tall, window);

    expect(placement).toEqual({ top: window.height - tall.height - 8, left: 8 });
  });

  it('sits a third of the way down without edited lines', () => {
    expect(equationDialogPlacement(undefined, DIALOG, WINDOW)).toEqual({ top: 500 / 3, left: 300 });
  });

  it('sits a third of the way down when the edited lines are scrolled out of view above', () => {
    const placement = equationDialogPlacement({ top: -200, bottom: -176, left: 50 }, DIALOG, WINDOW);

    expect(placement).toEqual({ top: 500 / 3, left: 300 });
  });

  it('sits a third of the way down when the edited lines are scrolled out of view below', () => {
    const placement = equationDialogPlacement({ top: 1200, bottom: 1224, left: 50 }, DIALOG, WINDOW);

    expect(placement).toEqual({ top: 500 / 3, left: 300 });
  });

  it('treats edited lines that end exactly at the top of the window as out of view', () => {
    const placement = equationDialogPlacement({ top: -24, bottom: 0, left: 50 }, DIALOG, WINDOW);

    expect(placement).toEqual({ top: 500 / 3, left: 300 });
  });

  it('treats edited lines that start exactly at the bottom of the window as out of view', () => {
    const placement = equationDialogPlacement({ top: 800, bottom: 824, left: 50 }, DIALOG, WINDOW);

    expect(placement).toEqual({ top: 500 / 3, left: 300 });
  });

  it('goes below edited lines that still show one pixel at the top of the window', () => {
    const placement = equationDialogPlacement({ top: -23, bottom: 1, left: 50 }, DIALOG, WINDOW);

    expect(placement).toEqual({ top: 9, left: 50 });
  });

  it('goes above edited lines that still show one pixel at the bottom of the window', () => {
    const placement = equationDialogPlacement({ top: 799, bottom: 823, left: 50 }, DIALOG, WINDOW);

    expect(placement).toEqual({ top: 491, left: 50 });
  });
});
