/** The most often a window tells the app it had input, which puts off the idle lock of protected notes. */
export const INPUT_REPORT_INTERVAL_MS = 5_000;

const INPUT_EVENT_TYPES = ['keydown', 'pointerdown', 'wheel'] as const;

/** A window, or a fake of one in tests. */
export type InputSource = EventTarget & { readonly document: Pick<Document, 'hasFocus'> };

/**
 * Reports input at once, or at the end of the interval when the last report was sooner, so the app
 * never sees input as older than it was: the idle lock is never early and at most one interval late.
 */
export function reportInputForIdleLock(source: InputSource, reportInput: () => void): void {
  const reports = new InputReports(reportInput);
  const listenerOptions = { capture: true, passive: true };
  for (const type of INPUT_EVENT_TYPES) {
    source.addEventListener(type, () => reports.noteInput(), listenerOptions);
  }
  // A pointer that only passes over a window while the user works in another app is not input here.
  source.addEventListener(
    'pointermove',
    () => {
      if (source.document.hasFocus()) reports.noteInput();
    },
    listenerOptions,
  );
}

class InputReports {
  private lastReportMs = Number.NEGATIVE_INFINITY;
  private isReportWaiting = false;

  constructor(private readonly reportInput: () => void) {}

  noteInput(): void {
    if (this.isReportWaiting) return;
    const sinceLastReportMs = performance.now() - this.lastReportMs;
    if (sinceLastReportMs >= INPUT_REPORT_INTERVAL_MS) {
      this.reportNow();
      return;
    }
    this.isReportWaiting = true;
    setTimeout(() => {
      this.isReportWaiting = false;
      this.reportNow();
    }, INPUT_REPORT_INTERVAL_MS - sinceLastReportMs);
  }

  private reportNow(): void {
    this.lastReportMs = performance.now();
    this.reportInput();
  }
}
