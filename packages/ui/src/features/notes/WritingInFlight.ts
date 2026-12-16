/**
 * The note writing that has not finished yet, so a stop can let it finish.
 *
 * A write started while a caller is already waiting is waited for too: a stop that took a snapshot
 * of the writing in flight could let go while the last write was still starting the next one.
 *
 * Following a write observes whether it failed, so a caller that drops the promise no longer has
 * its failure reported as unhandled. Every caller here awaits what it gets back.
 */
export class WritingInFlight {
  private readonly writing = new Set<Promise<unknown>>();

  /** Follows one write, giving back exactly what it resolves or rejects with. */
  track<T>(written: Promise<T>): Promise<T> {
    this.writing.add(written);
    const forget = () => this.writing.delete(written);
    written.then(forget, forget);
    return written;
  }

  /** Resolves once nothing is being written, however many writes start while waiting. */
  async quiet(): Promise<void> {
    while (this.writing.size > 0) await Promise.allSettled([...this.writing]);
  }
}
