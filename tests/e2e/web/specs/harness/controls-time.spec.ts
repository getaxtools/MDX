import { afterEach, describe, expect, it } from 'vitest';
import { WebApp } from '../../support/WebApp';

const MINUTE_MS = 60_000;
const START = new Date('2026-05-04T08:30:00Z');

describe('the fake clock of the browser harness', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  function pageTime(): Promise<number> {
    return app.page.evaluate(() => Date.now());
  }

  it('starts the page at the time the test chose', async () => {
    app = await WebApp.launch({ fakeClock: { startsAt: START } });

    const elapsedMs = (await pageTime()) - START.getTime();

    expect(elapsedMs).toBeGreaterThanOrEqual(0);
    expect(elapsedMs).toBeLessThan(MINUTE_MS);
  });

  it('moves the time on and runs the timers that fall due', async () => {
    app = await WebApp.launch({ fakeClock: { startsAt: START } });
    await app.page.evaluate(() => {
      window.setTimeout(() => {
        document.documentElement.dataset.timerRan = 'true';
      }, 120_000);
    });
    const before = await pageTime();

    await app.advanceTime(MINUTE_MS);
    expect(await app.page.evaluate(() => document.documentElement.dataset.timerRan)).toBeUndefined();
    await app.advanceTime(MINUTE_MS);

    expect(await app.page.evaluate(() => document.documentElement.dataset.timerRan)).toBe('true');
    expect((await pageTime()) - before).toBeGreaterThanOrEqual(2 * MINUTE_MS);
  });

  it('refuses to move a clock the app was not given', async () => {
    app = await WebApp.launch();

    await expect(app.advanceTime(MINUTE_MS)).rejects.toThrow('without a fake clock');
  });
});
