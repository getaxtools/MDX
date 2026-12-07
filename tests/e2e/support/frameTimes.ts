/** One refresh of a 60 Hz display. */
export const DISPLAY_REFRESH_MS = 1000 / 60;
const PERCENTILE_95 = 0.95;

export interface FrameTimeSummary {
  readonly frames: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly worstMs: number;
  /** The display refreshes that showed no new frame. */
  readonly droppedFrames: number;
}

export function medianOf(values: readonly number[]): number {
  return percentileOf(values, 0.5);
}

/** Nearest rank: the smallest value that at least this share of the values do not exceed. */
function percentileOf(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((first, second) => first - second);
  const rank = Math.max(Math.ceil(share * sorted.length), 1);
  return sorted[rank - 1] ?? 0;
}

/** Sums up the times between drawn frames, as `requestAnimationFrame` reports them. */
export function summarizeFrameTimes(frameMilliseconds: readonly number[]): FrameTimeSummary {
  const droppedFrames = frameMilliseconds.reduce(
    (dropped, frameMs) => dropped + Math.max(Math.round(frameMs / DISPLAY_REFRESH_MS) - 1, 0),
    0,
  );
  return {
    frames: frameMilliseconds.length,
    medianMs: medianOf(frameMilliseconds),
    p95Ms: percentileOf(frameMilliseconds, PERCENTILE_95),
    worstMs: frameMilliseconds.length === 0 ? 0 : Math.max(...frameMilliseconds),
    droppedFrames,
  };
}

export function describeFrameTimes(summary: FrameTimeSummary): string {
  return `${String(summary.frames)} frames, median ${summary.medianMs.toFixed(1)} ms, p95 ${summary.p95Ms.toFixed(1)} ms, worst ${summary.worstMs.toFixed(1)} ms, ${String(summary.droppedFrames)} dropped`;
}
