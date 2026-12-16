/** What a window about to close asks the viewer, or a fake of it in tests. */
export interface ClosingViewer {
  isCopyingNotes(): boolean;
  confirmClosingDuringNotesMove(): Promise<boolean>;
  confirmClosingWindow(): Promise<boolean>;
  hasUnsavedDocuments(): boolean;
  saveNow(): Promise<void>;
  settleTurnedOffKinds(): Promise<void>;
}

/** The window being closed, or a fake of it in tests. */
export interface ClosingWindow {
  destroy(): Promise<void>;
}

/** The close request the window was given, or a fake of it in tests. */
export interface CloseRequest {
  preventDefault(): void;
}

export interface ClosingSteps {
  viewer: ClosingViewer;
  window: ClosingWindow;
  /** Tells the app this window stayed, so a later close of it counts again. */
  closeCancelled: () => Promise<unknown>;
}

/**
 * Saves and lets every kind that was turned off finish writing before a window goes, asking the
 * reader first when closing now would lose something.
 *
 * The close is always held off and the window destroyed here, even when there is nothing to ask,
 * because saving and finishing are both asynchronous: a close left to go ahead takes the window
 * while they are still running.
 */
export async function closeWindowAfterSaving(event: CloseRequest, steps: ClosingSteps): Promise<void> {
  const { viewer, window } = steps;
  event.preventDefault();
  if (viewer.isCopyingNotes()) {
    if (!(await viewer.confirmClosingDuringNotesMove())) return;
    if (!(await viewer.confirmClosingWindow())) return;
  } else if (viewer.hasUnsavedDocuments() && !(await viewer.confirmClosingWindow())) {
    // Exit may have asked every window to close; this one stays, so later closes count again.
    await steps.closeCancelled();
    return;
  }
  await viewer.saveNow();
  await viewer.settleTurnedOffKinds();
  await window.destroy();
}
