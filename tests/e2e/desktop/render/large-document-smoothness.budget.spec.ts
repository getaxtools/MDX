import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { DesktopApp } from '../../support/DesktopApp';
import {
  describeFrameTimes,
  medianOf,
  summarizeFrameTimes,
  type FrameTimeSummary,
} from '../../support/frameTimes';
import { largeDocument } from '../../support/largeDocuments';
import { scrollUntilDrawnMilliseconds } from '../../support/scrollUntilDrawnMilliseconds';
import { TestWorkspace } from '../../support/TestWorkspace';

const RESULTS_FOLDER = 'C:/mdx-build/smoothness';
const LARGE_DOCUMENT = 'one-megabyte.md';
const LARGE_DOCUMENT_TEXT = largeDocument(1_000_000);
const OPEN_WAIT_MS = 60_000;
/** Lets the work of opening end, so a pass measures only what it does itself. */
const SETTLE_MS = 5000;
const RUNS = 3;
/** Two refreshes of a 60 Hz display (33.3 ms, measured as 33.3 to 33.4): most scrolling frames come at least this often. */
const SCROLL_FRAME_BUDGET_MS = 34;
/** Held PageDown repeats about this often, each step most of a screen, as the browser scrolls a page. */
const PAGE_STEP_INTERVAL_MS = 33;
const PAGE_STEP_SHARE_OF_SCREEN = 0.875;
/** A wheel turned quickly: a notch a frame. */
const WHEEL_STEP_PX = 120;
const WHEEL_STEP_INTERVAL_MS = 16;
const WHEEL_PASS_MS = 5000;
const PAGE_PASS_LONGEST_MS = 100_000;
const ZOOM_STEPS = 4;
const ZOOM_STEP_INTERVAL_MS = 250;
const PASS_WAIT_MS = 120_000;
const TEST_TIMEOUT_MS = 600_000;

interface ScrollPass {
  readonly stepPx: number;
  readonly intervalMs: number;
  readonly longestMs: number;
}

interface ScrollPassResult {
  readonly frames: readonly number[];
  readonly scrolledPx: number;
  readonly endPx: number;
}

interface ScrollRun {
  readonly pages: FrameTimeSummary;
  readonly wheel: FrameTimeSummary;
  readonly pagesScrolledPx: number;
  readonly documentEndPx: number;
}

interface ZoomPassResult {
  readonly frames: readonly number[];
  readonly zoomedPercent: number;
  readonly isTextDrawnWhenZoomed: boolean;
  readonly isTextDrawnAfterScrollingZoomed: boolean;
  readonly endPercent: number;
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Kept outside the repository: the numbers go into the task notes by hand. */
function record(line: string) {
  mkdirSync(RESULTS_FOLDER, { recursive: true });
  const browserArguments = process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ?? 'none';
  appendFileSync(
    `${RESULTS_FOLDER}/smoothness.txt`,
    `${new Date().toISOString()} [extra webview arguments: ${browserArguments}] ${line}\n`,
  );
}

/** The median of each measure over the runs. */
function medianSummary(summaries: readonly FrameTimeSummary[]): FrameTimeSummary {
  return {
    frames: medianOf(summaries.map((summary) => summary.frames)),
    medianMs: medianOf(summaries.map((summary) => summary.medianMs)),
    p95Ms: medianOf(summaries.map((summary) => summary.p95Ms)),
    worstMs: medianOf(summaries.map((summary) => summary.worstMs)),
    droppedFrames: medianOf(summaries.map((summary) => summary.droppedFrames)),
  };
}

/**
 * Scrolls the document area in steps, from where it is to its end or for a while, and records the
 * time between drawn frames meanwhile. Runs in the page on its own, so the driver adds no delay.
 */
async function startScrollPass(browser: WebdriverIO.Browser, pass: ScrollPass): Promise<void> {
  await browser.execute(({ stepPx, intervalMs, longestMs }: ScrollPass) => {
    const area = document.querySelector<HTMLElement>('main.document-area');
    if (!area) throw new Error('No document area');
    const recording = { frames: [] as number[], isDone: false, scrolledPx: 0, endPx: 0 };
    (globalThis as { framePass?: typeof recording }).framePass = recording;
    let previous = performance.now();
    const frame = (now: number) => {
      recording.frames.push(now - previous);
      previous = now;
      if (!recording.isDone) requestAnimationFrame(frame);
    };
    requestAnimationFrame((now) => {
      previous = now;
      requestAnimationFrame(frame);
    });
    const startedAt = performance.now();
    let target = area.scrollTop;
    const steps = setInterval(() => {
      const end = area.scrollHeight - area.clientHeight;
      if (target >= end || performance.now() - startedAt > longestMs) {
        clearInterval(steps);
        setTimeout(() => {
          recording.scrolledPx = area.scrollTop;
          recording.endPx = area.scrollHeight - area.clientHeight;
          recording.isDone = true;
        }, 1000);
        return;
      }
      // A step from the last target, as the browser adds key and wheel steps while one is still moving.
      target = Math.min(target + stepPx, end);
      area.scrollTo({ top: target, behavior: 'smooth' });
    }, intervalMs);
  }, pass);
}

/** Zooms the document in and out with Ctrl and the wheel, step by step, recording frames meanwhile. */
async function startZoomPass(browser: WebdriverIO.Browser): Promise<void> {
  await browser.execute(
    (steps: number, intervalMs: number, scrollStepPx: number) => {
      const area = document.querySelector<HTMLElement>('main.document-area');
      if (!area) throw new Error('No document area');
      const recording = {
        frames: [] as number[],
        isDone: false,
        zoomedPercent: 0,
        isTextDrawnWhenZoomed: false,
        isTextDrawnAfterScrollingZoomed: false,
        endPercent: 0,
      };
      (globalThis as { framePass?: typeof recording }).framePass = recording;
      const zoomPercent = () => {
        const zoom = document.querySelector<HTMLElement>('main article')?.style.zoom ?? '';
        return zoom === '' ? 100 : Math.round(Number(zoom) * 100);
      };
      const isTextDrawn = () => {
        const box = area.getBoundingClientRect();
        const shown = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        if (shown === null) return false;
        const isPlaceholder =
          shown.closest('[data-placeholder]') !== null || shown.matches('.document-sections');
        return shown.closest('article') !== null && !isPlaceholder;
      };
      const pause = (milliseconds: number) =>
        new Promise((resolve) => {
          setTimeout(resolve, milliseconds);
        });
      const textDrawnSoon = async () => {
        const until = performance.now() + 2000;
        while (performance.now() < until) {
          if (isTextDrawn()) return true;
          await pause(50);
        }
        return false;
      };
      let previous = performance.now();
      const frame = (now: number) => {
        recording.frames.push(now - previous);
        previous = now;
        if (!recording.isDone) requestAnimationFrame(frame);
      };
      requestAnimationFrame((now) => {
        previous = now;
        requestAnimationFrame(frame);
      });
      const turnWheel = (deltaY: number) =>
        area.dispatchEvent(
          new WheelEvent('wheel', { deltaY, ctrlKey: true, bubbles: true, cancelable: true }),
        );
      const turnWheelTimes = async (deltaY: number) => {
        for (let turn = 0; turn < steps; turn += 1) {
          turnWheel(deltaY);
          await pause(intervalMs);
        }
      };
      void (async () => {
        await turnWheelTimes(-100);
        recording.zoomedPercent = zoomPercent();
        recording.isTextDrawnWhenZoomed = await textDrawnSoon();
        // The preview draws the sections that came into view as the area scrolls, not as it zooms.
        area.scrollBy({ top: scrollStepPx });
        recording.isTextDrawnAfterScrollingZoomed = await textDrawnSoon();
        await turnWheelTimes(100);
        await pause(1000);
        recording.endPercent = zoomPercent();
        recording.isDone = true;
      })();
    },
    ZOOM_STEPS,
    ZOOM_STEP_INTERVAL_MS,
    WHEEL_STEP_PX,
  );
}

async function finishedPass<Result>(browser: WebdriverIO.Browser): Promise<Result> {
  await browser.waitUntil(
    () =>
      browser.execute(() => (globalThis as { framePass?: { isDone: boolean } }).framePass?.isDone === true),
    { timeout: PASS_WAIT_MS, interval: 500, timeoutMsg: 'The pass never ended' },
  );
  return browser.execute(() => (globalThis as { framePass?: unknown }).framePass) as Promise<Result>;
}

describe('Large documents stay smooth to scroll and zoom', () => {
  let workspace: TestWorkspace | undefined;
  let app: DesktopApp | undefined;

  afterEach(async () => {
    await closeApp();
  });

  async function closeApp() {
    await app?.quit();
    app = undefined;
    workspace?.remove();
    workspace = undefined;
  }

  async function openLargeDocument(): Promise<WebdriverIO.Browser> {
    workspace = TestWorkspace.create();
    writeFileSync(workspace.documentPath(LARGE_DOCUMENT), LARGE_DOCUMENT_TEXT);
    app = await DesktopApp.launch({ workspace, documentFileNames: [LARGE_DOCUMENT] });
    await app.browser.$('main article h2').waitForExist({ timeout: OPEN_WAIT_MS });
    await delay(SETTLE_MS);
    return app.browser;
  }

  async function scrollPasses(): Promise<ScrollRun> {
    const browser = await openLargeDocument();
    const screenPx = await browser.execute(
      () => document.querySelector<HTMLElement>('main.document-area')?.clientHeight ?? 0,
    );
    await startScrollPass(browser, {
      stepPx: Math.round(screenPx * PAGE_STEP_SHARE_OF_SCREEN),
      intervalMs: PAGE_STEP_INTERVAL_MS,
      longestMs: PAGE_PASS_LONGEST_MS,
    });
    const pagePass = await finishedPass<ScrollPassResult>(browser);
    await scrollUntilDrawnMilliseconds(browser, 0);
    await delay(SETTLE_MS);
    await startScrollPass(browser, {
      stepPx: WHEEL_STEP_PX,
      intervalMs: WHEEL_STEP_INTERVAL_MS,
      longestMs: WHEEL_PASS_MS,
    });
    const wheelPass = await finishedPass<ScrollPassResult>(browser);
    await closeApp();
    return {
      pages: summarizeFrameTimes(pagePass.frames),
      wheel: summarizeFrameTimes(wheelPass.frames),
      pagesScrolledPx: pagePass.scrolledPx,
      documentEndPx: pagePass.endPx,
    };
  }

  it(
    'scrolling a 1 MB document from top to bottom stays smooth',
    async () => {
      const runs: ScrollRun[] = [];
      for (let run = 0; run < RUNS; run += 1) runs.push(await scrollPasses());
      const pages = medianSummary(runs.map((run) => run.pages));
      const wheel = medianSummary(runs.map((run) => run.wheel));
      for (const [index, run] of runs.entries())
        record(
          `run ${String(index + 1)}: page steps over ${String(run.pagesScrolledPx)} of ${String(run.documentEndPx)} px ${describeFrameTimes(run.pages)}; wheel steps ${describeFrameTimes(run.wheel)}`,
        );
      record(
        `scrolling a 1 MB document, median of ${String(RUNS)}: page steps top to bottom ${describeFrameTimes(pages)}; wheel steps ${describeFrameTimes(wheel)}`,
      );

      for (const run of runs) expect(run.pagesScrolledPx).toBeGreaterThanOrEqual(run.documentEndPx - 1);
      expect(pages.p95Ms).toBeLessThanOrEqual(SCROLL_FRAME_BUDGET_MS);
      expect(wheel.p95Ms).toBeLessThanOrEqual(SCROLL_FRAME_BUDGET_MS);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a 1 MB document zooms in and out and shows its text after a scroll at the zoomed size',
    async () => {
      const runs: ZoomPassResult[] = [];
      for (let run = 0; run < RUNS; run += 1) {
        const browser = await openLargeDocument();
        await scrollUntilDrawnMilliseconds(browser, 0.5);
        await delay(SETTLE_MS);
        await startZoomPass(browser);
        runs.push(await finishedPass<ZoomPassResult>(browser));
        await closeApp();
      }
      const summaries = runs.map((run) => summarizeFrameTimes(run.frames));
      for (const [index, summary] of summaries.entries())
        record(
          `zoom run ${String(index + 1)}: ${describeFrameTimes(summary)}; text drawn at the zoomed place before a scroll: ${String(runs[index]?.isTextDrawnWhenZoomed)}`,
        );
      record(
        `zooming a 1 MB document in ${String(ZOOM_STEPS)} steps and out again, median of ${String(RUNS)}: ${describeFrameTimes(medianSummary(summaries))}`,
      );

      for (const run of runs) {
        expect(run.zoomedPercent).toBe(175);
        expect(run.isTextDrawnAfterScrollingZoomed).toBe(true);
        expect(run.endPercent).toBe(100);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
