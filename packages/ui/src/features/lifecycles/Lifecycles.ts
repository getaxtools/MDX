/** What a workspace kind or a feature runs while it is turned on; nothing of it is built while it is off. */
export interface LifecycleOwner {
  /** The kind or feature it belongs to. */
  readonly id: string;
  start(): void;
  /**
   * Ends every listener, timer and native work it started and drops its state. An owner holding work
   * the reader has not answered for returns a promise that stays pending until that work is written.
   */
  stop(): void | Promise<void>;
}

/**
 * Starts the owner of each kind or feature that is on, and stops the owner of each that is turned
 * off. Following a change cannot wait, because a session announces its changes to listeners that
 * return nothing, so a stop that is still writing is held here instead: the owner does not start
 * again until its own stop has finished, and a caller that can wait uses `settled`.
 *
 * What the reader has asked for, what is running and what is stopping are kept apart, because
 * between them a stop may still be writing: a kind turned off and on again while that happens must
 * not be started or stopped twice over. What is stopping is what holds a start off; it is emptied a
 * step before what is unfinished, so a caller waits while either of them holds something.
 */
export class Lifecycles {
  private readonly wantedIds = new Set<string>();
  private readonly runningIds = new Set<string>();
  private readonly stoppingIds = new Set<string>();
  private readonly unfinished = new Map<string, Promise<void>>();
  private readonly waitingForQuiet = new Set<() => void>();

  constructor(
    private readonly owners: readonly LifecycleOwner[],
    private readonly onStartFailed?: (id: string, error: unknown) => void,
  ) {}

  follow(isTurnedOn: (id: string) => boolean): void {
    for (const owner of this.owners) {
      if (isTurnedOn(owner.id)) this.want(owner);
      else this.unwant(owner);
    }
  }

  stopAll(): void {
    for (const owner of this.owners) this.unwant(owner);
  }

  /**
   * Resolves once every stop that was still writing has finished, for a caller that can wait. A
   * caller is let go by the stop that leaves nothing writing, not by asking again, because between
   * two stops there is a moment with nothing to wait on and a caller asking then would be told that
   * the work it is waiting for is done.
   */
  async settled(): Promise<void> {
    if (!this.isWriting()) return;
    await new Promise<void>((resolve) => this.waitingForQuiet.add(resolve));
  }

  private isWriting(): boolean {
    return this.stoppingIds.size > 0 || this.unfinished.size > 0;
  }

  private letGoOfWaitersIfQuiet(): void {
    if (this.isWriting()) return;
    const waiting = [...this.waitingForQuiet];
    this.waitingForQuiet.clear();
    for (const resolve of waiting) resolve();
  }

  /** A kind whose stop is still writing starts again from that stop, not from here. */
  private want(owner: LifecycleOwner): void {
    if (this.wantedIds.has(owner.id)) return;
    this.wantedIds.add(owner.id);
    if (this.stoppingIds.has(owner.id)) return;
    this.startNow(owner);
  }

  private unwant(owner: LifecycleOwner): void {
    if (!this.wantedIds.has(owner.id)) return;
    this.wantedIds.delete(owner.id);
    if (!this.runningIds.has(owner.id)) return;
    this.stopNow(owner);
  }

  private startNow(owner: LifecycleOwner): void {
    this.runningIds.add(owner.id);
    owner.start();
  }

  private stopNow(owner: LifecycleOwner): void {
    this.runningIds.delete(owner.id);
    const stopping = owner.stop();
    if (!(stopping instanceof Promise)) return;
    this.stoppingIds.add(owner.id);
    const ended = stopping.then(
      () => this.endStopping(owner),
      () => this.endStopping(owner),
    );
    this.track(owner.id, ended);
  }

  /**
   * A kind stops being held off in the same step as it may start again, because a kind turned back
   * on between the two would otherwise be held off by a stop that has already finished. A start
   * that throws here is reported and dropped, because this runs inside the promise `settled` waits
   * on and a window waiting to close must not be held by a kind that failed to start again.
   */
  private endStopping(owner: LifecycleOwner): void {
    this.stoppingIds.delete(owner.id);
    try {
      this.startAgainIfWanted(owner);
    } catch (error) {
      this.onStartFailed?.(owner.id, error);
    }
  }

  /**
   * A kind the reader turned back on while its stop was writing starts once that writing is done,
   * and only if it is still wanted by then. A stop that fails has still ended the owner, so the
   * kind is freed either way rather than held off by work that will never finish.
   */
  private startAgainIfWanted(owner: LifecycleOwner): void {
    if (!this.wantedIds.has(owner.id) || this.runningIds.has(owner.id)) return;
    this.startNow(owner);
  }

  /**
   * A kind stopped again after an earlier stop finished, but before `settled` has let go of it,
   * waits behind that earlier one, so that neither flush is dropped from what `settled` covers.
   */
  private track(id: string, work: Promise<void>): void {
    const earlier = this.unfinished.get(id);
    const combined = earlier ? Promise.all([earlier, work]).then(() => undefined) : work;
    const tracked: Promise<void> = combined.then(() => this.forget(id, tracked));
    this.unfinished.set(id, tracked);
  }

  private forget(id: string, tracked: Promise<void>): void {
    if (this.unfinished.get(id) !== tracked) return;
    this.unfinished.delete(id);
    this.letGoOfWaitersIfQuiet();
  }
}
