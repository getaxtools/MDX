import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { preloadWhenIdle } from './preloadWhenIdle';

function moduleLoadedIn(
  order: string[],
  name: string,
  result: () => Promise<void> = () => Promise.resolve(),
) {
  return {
    load: vi.fn(() => {
      order.push(name);
      return result();
    }),
  };
}

describe('preloadWhenIdle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads nothing while the window is left untouched', async () => {
    const order: string[] = [];
    const stop = preloadWhenIdle([moduleLoadedIn(order, 'settings')]);

    await vi.runAllTimersAsync();

    expect(order).toEqual([]);
    stop();
  });

  it('loads the modules one after another in idle time after the first input', async () => {
    const order: string[] = [];
    const settings = moduleLoadedIn(order, 'settings', () => Promise.reject(new Error('chunk missing')));
    const palette = moduleLoadedIn(order, 'palette');
    const stop = preloadWhenIdle([settings, palette]);

    globalThis.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(order).toEqual([]);
    await vi.runAllTimersAsync();

    expect(order).toEqual(['settings', 'palette']);
    globalThis.dispatchEvent(new Event('pointerdown'));
    await vi.runAllTimersAsync();
    expect(palette.load).toHaveBeenCalledTimes(1);
    stop();
  });

  it('loads nothing more once stopped', async () => {
    const order: string[] = [];
    const stop = preloadWhenIdle([moduleLoadedIn(order, 'settings'), moduleLoadedIn(order, 'palette')]);

    globalThis.dispatchEvent(new Event('pointerdown'));
    stop();
    await vi.runAllTimersAsync();

    expect(order).toEqual([]);
  });
});
