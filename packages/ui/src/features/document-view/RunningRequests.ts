/**
 * Drops a request while the same one on the same content is still running, so that asking again
 * for a copy of a long document does not build further copies of it beside the first.
 */
export class RunningRequests {
  private readonly running = new WeakMap<object, Set<string>>();

  async runUnlessRunning(content: object, request: string, run: () => Promise<void>): Promise<void> {
    const requests = this.running.get(content) ?? new Set<string>();
    if (requests.has(request)) return;
    this.running.set(content, requests.add(request));
    try {
      await run();
    } finally {
      requests.delete(request);
    }
  }
}
