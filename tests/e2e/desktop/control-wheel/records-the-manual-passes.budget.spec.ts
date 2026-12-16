import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ControlWheelPage } from '../../pages/ControlWheelPage';
import type { DesktopApp } from '../../support/DesktopApp';
import type { DevTools } from '../../support/DevTools';
import { PASS_FOLDER, preparePassFolder, SETTLE_MS } from '../../support/controlWheelPassFiles';
import {
  type ControlWheelPassSession,
  startControlWheelPass,
  openAndReadAnimations,
} from '../../support/ControlWheelPassSession';

/** A long animation frame or long task is one of 50 ms or more, by the browsers' own definition. */
const LONG_FRAME_MS = 50;
/** Frames with little work of the page's own have taken up to 180 ms on a busy machine; far more means the wheel is slow to draw. */
const OPENING_FRAME_CEILING_MS = 300;
const OPEN_MOTION_BUDGET_MS = 200;
const MICROSECONDS_PER_MILLISECOND = 1000;

const findings: string[] = [];

function record(line: string): void {
  findings.push(line);
}

interface TraceEvent {
  name?: string;
  dur?: number;
  ph?: string;
  pid?: number;
  tid?: number;
  args?: { name?: string };
}

interface PageLongFrame {
  type: string;
  durationMs: number;
  /** A lower bound: the frame lists only scripts of 5 ms or more, and no work that runs no script. */
  ownWorkMs: number;
}

/** Only the page's main thread counts, because GPU and browser process tasks include time blocked on the system. */
function pageMainThreadTasks(traceEvents: readonly TraceEvent[]): TraceEvent[] {
  const pageMainThreads = new Set(
    traceEvents
      .filter(
        (event) => event.ph === 'M' && event.name === 'thread_name' && event.args?.name === 'CrRendererMain',
      )
      .map((event) => `${String(event.pid)}:${String(event.tid)}`),
  );
  return traceEvents.filter(
    (event) => event.name === 'RunTask' && pageMainThreads.has(`${String(event.pid)}:${String(event.tid)}`),
  );
}

/**
 * Records what the control wheel's manual passes can measure in time: long frames while it opens and
 * how long its motion runs. What it writes goes to MDX_WHEEL_PASS_FOLDER.
 */
describe('control wheel passes, within budget', () => {
  let session: ControlWheelPassSession;
  let app: DesktopApp;
  let controlWheel: ControlWheelPage;
  let devTools: DevTools;

  beforeAll(preparePassFolder);

  afterAll(() => {
    writeFileSync(join(PASS_FOLDER, 'budget-measurements.txt'), `${findings.join('\n')}\n`);
  });

  beforeEach(async () => {
    session = await startControlWheelPass();
    ({ app, controlWheel, devTools } = session);
  });

  afterEach(async () => {
    await session.stop();
  });

  it('opens without a long frame', async () => {
    await devTools.send('Tracing.start', {
      categories:
        'toplevel,devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame',
      transferMode: 'ReportEvents',
    });
    const traceEvents: TraceEvent[] = [];
    const stopCollecting = devTools.on('Tracing.dataCollected', (params) => {
      traceEvents.push(...(params as { value: typeof traceEvents }).value);
    });
    await app.browser.execute(() => {
      const seen: PageLongFrame[] = [];
      (globalThis as { wheelLongFrames?: typeof seen }).wheelLongFrames = seen;
      for (const type of ['long-animation-frame', 'longtask']) {
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              const frame = entry as PerformanceEntry & {
                renderStart?: number;
                scripts?: { startTime: number; duration: number }[];
              };
              const frameEnd = entry.startTime + entry.duration;
              const renderStart =
                frame.renderStart !== undefined && frame.renderStart > 0 ? frame.renderStart : frameEnd;
              const scriptMs = (frame.scripts ?? [])
                .filter((script) => script.startTime < renderStart)
                .reduce((total, script) => total + script.duration, 0);
              const renderMs = frameEnd - renderStart;
              seen.push({
                type,
                durationMs: entry.duration,
                ownWorkMs: type === 'longtask' ? entry.duration : scriptMs + renderMs,
              });
            }
          }).observe({ type, buffered: false });
        } catch {
          // This WebView2 does not report that entry type.
        }
      }
    });

    await controlWheel.openControlWheel();
    await app.browser.pause(SETTLE_MS);
    const pageLongFrames = await app.browser.execute(
      () => (globalThis as { wheelLongFrames?: PageLongFrame[] }).wheelLongFrames ?? [],
    );
    const pageSlowFrames = pageLongFrames.filter((frame) => frame.ownWorkMs >= LONG_FRAME_MS);
    const longestFrameMs = Math.max(0, ...pageLongFrames.map((frame) => frame.durationMs));
    const longestTimeOutsideOwnWorkMs = Math.max(
      0,
      ...pageLongFrames.map((frame) => frame.durationMs - frame.ownWorkMs),
    );
    const traceEnded = new Promise<void>((resolve) =>
      devTools.on('Tracing.tracingComplete', () => resolve()),
    );
    await devTools.send('Tracing.end');
    await traceEnded;
    stopCollecting();
    writeFileSync(join(PASS_FOLDER, 'wheel-open-trace.json'), JSON.stringify({ traceEvents }));
    const pageTasks = pageMainThreadTasks(traceEvents);
    const longTasks = pageTasks.filter(
      (event) => (event.dur ?? 0) >= LONG_FRAME_MS * MICROSECONDS_PER_MILLISECOND,
    );
    const longestTaskMs = Math.max(
      0,
      ...pageTasks.map((event) => (event.dur ?? 0) / MICROSECONDS_PER_MILLISECOND),
    );
    const taskCount = pageTasks.length;
    record(
      `opening: ${String(pageLongFrames.length)} long frames seen by the page, ${String(pageSlowFrames.length)} of them from its own work, the longest ${longestFrameMs.toFixed(1)} ms with ${longestTimeOutsideOwnWorkMs.toFixed(1)} ms outside its own work; trace has ${String(taskCount)} tasks, of them ${String(longTasks.length)} tasks of ${String(LONG_FRAME_MS)} ms or more, the longest ${longestTaskMs.toFixed(1)} ms`,
    );

    expect(taskCount).toBeGreaterThan(0);
    expect(pageSlowFrames).toEqual([]);
    expect(longestFrameMs).toBeLessThan(OPENING_FRAME_CEILING_MS);
    expect(longTasks).toEqual([]);
  });

  async function closeAndTimeTheNextOpening(): Promise<number> {
    await controlWheel.pressInWheel('Escape');
    await app.browser.waitUntil(async () => !(await controlWheel.isOpen()));
    await app.browser.pause(SETTLE_MS);
    return controlWheel.openMotionMs();
  }

  it('with motion allowed, finishes opening within 200 ms and switches before it has closed', async () => {
    await session.emulate([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
    const { longestAnimationMs } = await openAndReadAnimations(app.browser);
    await controlWheel.wheel().waitForDisplayed();
    const firstOpeningMs = await closeAndTimeTheNextOpening();
    const openingMs = await closeAndTimeTheNextOpening();
    const { switchedAtMs, removedAtMs } = await controlWheel.chooseSegmentAndTimeTheClose('Notes');
    record(
      `motion allowed: the longest opening animation is set to ${longestAnimationMs.toFixed(1)} ms; measured openings took ${firstOpeningMs.toFixed(1)} ms and ${openingMs.toFixed(1)} ms; choosing switched after ${switchedAtMs.toFixed(1)} ms and the wheel was gone after ${removedAtMs.toFixed(1)} ms`,
    );

    expect(longestAnimationMs).toBeLessThanOrEqual(OPEN_MOTION_BUDGET_MS);
    expect(openingMs).toBeLessThanOrEqual(OPEN_MOTION_BUDGET_MS);
    expect(switchedAtMs).toBeLessThan(removedAtMs);
  });
});
