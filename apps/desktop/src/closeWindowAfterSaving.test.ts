import { describe, expect, it } from 'vitest';
import { closeWindowAfterSaving, type ClosingSteps } from './closeWindowAfterSaving';

interface ViewerAnswers {
  isCopyingNotes?: boolean;
  closingDuringNotesMove?: boolean;
  closingWindow?: boolean;
  hasUnsavedDocuments?: boolean;
}

/** Records every step in the order it was taken, and holds saving and finishing until released. */
function fakeClosing(answers: ViewerAnswers = {}) {
  const steps: string[] = [];
  const held: (() => void)[] = [];
  const hold = (step: string) => {
    steps.push(step);
    return new Promise<void>((resolve) => held.push(resolve));
  };
  const closing: ClosingSteps = {
    viewer: {
      isCopyingNotes: () => answers.isCopyingNotes ?? false,
      confirmClosingDuringNotesMove: () => {
        steps.push('asked about the notes move');
        return Promise.resolve(answers.closingDuringNotesMove ?? true);
      },
      confirmClosingWindow: () => {
        steps.push('asked about closing');
        return Promise.resolve(answers.closingWindow ?? true);
      },
      hasUnsavedDocuments: () => answers.hasUnsavedDocuments ?? false,
      saveNow: () => hold('saved'),
      settleTurnedOffKinds: () => hold('finished writing'),
    },
    window: { destroy: () => hold('destroyed') },
    closeCancelled: () => {
      steps.push('told the app the window stayed');
      return Promise.resolve();
    },
  };
  const event = {
    preventDefault: () => steps.push('held the close off'),
  };
  const letTheNextStepFinish = async () => {
    held.shift()?.();
    await Promise.resolve();
  };
  /** Lets every step the close is waiting on finish, however many turns they take to appear. */
  const letEveryStepFinish = async () => {
    for (let turn = 0; turn < 20; turn += 1) {
      held.shift()?.();
      await Promise.resolve();
    }
  };
  return { closing, event, steps, letTheNextStepFinish, letEveryStepFinish };
}

describe('closeWindowAfterSaving', () => {
  it('holds the close off before anything it has to wait for', async () => {
    const { closing, event, steps, letEveryStepFinish } = fakeClosing();

    const closed = closeWindowAfterSaving(event, closing);
    await letEveryStepFinish();
    await closed;

    expect(steps).toEqual(['held the close off', 'saved', 'finished writing', 'destroyed']);
  });

  it('destroys the window only after every kind turned off has finished writing', async () => {
    const { closing, event, steps, letTheNextStepFinish, letEveryStepFinish } = fakeClosing();

    const closed = closeWindowAfterSaving(event, closing);
    await letTheNextStepFinish();
    const stepsWhileWriting = [...steps];
    await letEveryStepFinish();
    await closed;

    expect(stepsWhileWriting).toEqual(['held the close off', 'saved', 'finished writing']);
    expect(steps).toEqual([...stepsWhileWriting, 'destroyed']);
  });

  it('asks nothing when there is nothing unsaved and no notes move', async () => {
    const { closing, event, steps, letEveryStepFinish } = fakeClosing();

    const closed = closeWindowAfterSaving(event, closing);
    await letEveryStepFinish();
    await closed;

    expect(steps).not.toContain('asked about closing');
    expect(steps).not.toContain('asked about the notes move');
  });

  it('asks before closing a window with unsaved documents', async () => {
    const { closing, event, steps, letEveryStepFinish } = fakeClosing({ hasUnsavedDocuments: true });

    const closed = closeWindowAfterSaving(event, closing);
    await letEveryStepFinish();
    await closed;

    expect(steps).toEqual([
      'held the close off',
      'asked about closing',
      'saved',
      'finished writing',
      'destroyed',
    ]);
  });

  it('keeps the window and tells the app it stayed when the reader keeps its unsaved documents', async () => {
    const { closing, event, steps } = fakeClosing({
      hasUnsavedDocuments: true,
      closingWindow: false,
    });

    await closeWindowAfterSaving(event, closing);

    expect(steps).toEqual(['held the close off', 'asked about closing', 'told the app the window stayed']);
  });

  it('asks about the notes move before asking about closing', async () => {
    const { closing, event, steps, letEveryStepFinish } = fakeClosing({ isCopyingNotes: true });

    const closed = closeWindowAfterSaving(event, closing);
    await letEveryStepFinish();
    await closed;

    expect(steps).toEqual([
      'held the close off',
      'asked about the notes move',
      'asked about closing',
      'saved',
      'finished writing',
      'destroyed',
    ]);
  });

  it('keeps the window when the reader keeps a notes move', async () => {
    const { closing, event, steps } = fakeClosing({
      isCopyingNotes: true,
      closingDuringNotesMove: false,
    });

    await closeWindowAfterSaving(event, closing);

    expect(steps).toEqual(['held the close off', 'asked about the notes move']);
  });

  it('keeps the window when the reader keeps a notes move it chose to close through', async () => {
    const { closing, event, steps } = fakeClosing({
      isCopyingNotes: true,
      closingWindow: false,
    });

    await closeWindowAfterSaving(event, closing);

    expect(steps).toEqual(['held the close off', 'asked about the notes move', 'asked about closing']);
  });

  it('asks about a notes move rather than about unsaved documents when both are waiting', async () => {
    const { closing, event, steps, letEveryStepFinish } = fakeClosing({
      isCopyingNotes: true,
      hasUnsavedDocuments: true,
    });

    const closed = closeWindowAfterSaving(event, closing);
    await letEveryStepFinish();
    await closed;

    expect(steps.filter((step) => step === 'asked about closing')).toEqual(['asked about closing']);
    expect(steps).toContain('asked about the notes move');
  });
});
