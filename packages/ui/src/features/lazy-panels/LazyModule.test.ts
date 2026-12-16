import { describe, expect, it, vi } from 'vitest';
import { LazyModule } from './LazyModule';

describe('LazyModule', () => {
  it('loads the code once however often it is asked for', async () => {
    const importModule = vi.fn(() => Promise.resolve('settings'));
    const module = new LazyModule(importModule);

    await Promise.all([module.load(), module.load()]);
    await module.load();

    expect(importModule).toHaveBeenCalledTimes(1);
  });

  it('hands out the loaded code at once after the first load', async () => {
    const module = new LazyModule(() => Promise.resolve('settings'));

    expect(module.loaded).toBeUndefined();
    await module.load();

    expect(module.loaded).toBe('settings');
  });

  it('tries again on the next request after a failed load', async () => {
    const importModule = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('chunk missing'))
      .mockResolvedValueOnce('settings');
    const module = new LazyModule(importModule);

    await expect(module.load()).rejects.toThrow('chunk missing');
    expect(module.loaded).toBeUndefined();

    await expect(module.load()).resolves.toBe('settings');
    expect(importModule).toHaveBeenCalledTimes(2);
  });
});
