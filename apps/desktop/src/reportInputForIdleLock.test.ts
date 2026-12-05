import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INPUT_REPORT_INTERVAL_MS, type InputSource, reportInputForIdleLock } from './reportInputForIdleLock';

function inputSource(isFocused = true): InputSource {
  return Object.assign(new EventTarget(), { document: { hasFocus: () => isFocused } });
}

describe('reportInputForIdleLock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports the first input at once', () => {
    const target = inputSource();
    const reportInput = vi.fn();
    reportInputForIdleLock(target, reportInput);

    target.dispatchEvent(new Event('keydown'));

    expect(reportInput).toHaveBeenCalledTimes(1);
  });

  it.each(['keydown', 'pointerdown', 'pointermove', 'wheel'])('counts %s as input', (type) => {
    const target = inputSource();
    const reportInput = vi.fn();
    reportInputForIdleLock(target, reportInput);

    target.dispatchEvent(new Event(type));

    expect(reportInput).toHaveBeenCalledTimes(1);
  });

  it('ignores events that are not input from the user', () => {
    const target = inputSource();
    const reportInput = vi.fn();
    reportInputForIdleLock(target, reportInput);

    target.dispatchEvent(new Event('scroll'));
    target.dispatchEvent(new Event('focus'));

    expect(reportInput).not.toHaveBeenCalled();
  });

  it('reports input that soon follows a report once, at the end of the interval', () => {
    const target = inputSource();
    const reportInput = vi.fn();
    reportInputForIdleLock(target, reportInput);
    target.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(1_000);

    target.dispatchEvent(new Event('pointermove'));
    target.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(INPUT_REPORT_INTERVAL_MS - 1_001);
    const reportsBeforeTheEnd = reportInput.mock.calls.length;
    vi.advanceTimersByTime(1);

    expect(reportsBeforeTheEnd).toBe(1);
    expect(reportInput).toHaveBeenCalledTimes(2);
  });

  it('reports at once again when the last report is a whole interval old', () => {
    const target = inputSource();
    const reportInput = vi.fn();
    reportInputForIdleLock(target, reportInput);
    target.dispatchEvent(new Event('keydown'));
    vi.advanceTimersByTime(INPUT_REPORT_INTERVAL_MS);

    target.dispatchEvent(new Event('keydown'));

    expect(reportInput).toHaveBeenCalledTimes(2);
  });

  it('reports nothing more while there is no input', () => {
    const target = inputSource();
    const reportInput = vi.fn();
    reportInputForIdleLock(target, reportInput);
    target.dispatchEvent(new Event('keydown'));

    vi.advanceTimersByTime(10 * INPUT_REPORT_INTERVAL_MS);

    expect(reportInput).toHaveBeenCalledTimes(1);
  });

  it('ignores a pointer passing over a window that does not have focus', () => {
    const target = inputSource(false);
    const reportInput = vi.fn();
    reportInputForIdleLock(target, reportInput);

    target.dispatchEvent(new Event('pointermove'));

    expect(reportInput).not.toHaveBeenCalled();
  });
});
