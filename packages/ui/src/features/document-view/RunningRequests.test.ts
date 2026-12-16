import { describe, expect, it, vi } from 'vitest';
import { RunningRequests } from './RunningRequests';

const never = () => new Promise<void>(() => undefined);

describe('RunningRequests', () => {
  it('drops a request that is still running on the same content', async () => {
    const requests = new RunningRequests();
    const content = {};
    const run = vi.fn(never);

    void requests.runUnlessRunning(content, 'copy', run);
    await requests.runUnlessRunning(content, 'copy', run);

    expect(run).toHaveBeenCalledOnce();
  });

  it('runs other requests and the same request on other content', () => {
    const requests = new RunningRequests();
    const content = {};
    const run = vi.fn(never);

    void requests.runUnlessRunning(content, 'copy', run);
    void requests.runUnlessRunning(content, 'export', run);
    void requests.runUnlessRunning({}, 'copy', run);

    expect(run).toHaveBeenCalledTimes(3);
  });

  it('runs a request again after it failed', async () => {
    const requests = new RunningRequests();
    const content = {};
    const failing = requests.runUnlessRunning(content, 'copy', () => Promise.reject(new Error('failed')));
    await expect(failing).rejects.toThrow('failed');
    const run = vi.fn(() => Promise.resolve());

    await requests.runUnlessRunning(content, 'copy', run);

    expect(run).toHaveBeenCalledOnce();
  });
});
