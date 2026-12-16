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

export interface LifecyclesOptions {
  /**
   * How long a stop that is still writing holds anything back: `settled` lets its caller go after it,
   * and the kind may start again after it even though its own stop has not finished.
   */
  readonly settleWithin?: number;
  readonly onStartFailed?: (id: string, error: unknown) => void;
}

/** What holds a kind off while its stop writes, until the stop ends or the deadline releases it. */
interface Hold {
  readonly release: () => void;
}

/** A caller waiting for the writing to go quiet, with the means to disarm its own deadline. */
interface QuietWaiter {
  readonly letGo: () => void;
  disarm: () => void;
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
  private readonly waitingForQuiet = new Set<QuietWaiter>();

  constructor(
    private readonly owners: readonly LifecycleOwner[],
    private readonly options: LifecyclesOptions = {},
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
   *
   * `settleWithin` is how long it waits before letting go anyway. It resolves rather than rejects,
   * because its caller is closing a window and a rejection there would hold the window open by
   * another route; the stop that overran is not cancelled, since nothing can cancel work already
   * under way, so the window closes while it is still writing. That is the deliberate trade: a stop
   * that never finishes would otherwise hold the window open with no way to close it.
   */
  async settled(): Promise<void> {
    if (!this.isWriting()) return;
    await new Promise<void>((resolve) => this.waitingForQuiet.add(this.waiterFor(resolve)));
  }

  /**
   * The deadline and the writing going quiet race, and whichever loses must not let the caller go a
   * second time. Letting go is the one exit from both: it drops the waiter and clears its timer, so
   * neither path can leave the other's bookkeeping behind.
   */
  private waiterFor(resolve: () => void): QuietWaiter {
    const { settleWithin } = this.options;
    let hasLetGo = false;
    const waiter: QuietWaiter = {
      letGo: () => {
        if (hasLetGo) return;
        hasLetGo = true;
        this.waitingForQuiet.delete(waiter);
        waiter.disarm();
        resolve();
      },
      disarm: () => undefined,
    };
    if (settleWithin === undefined) return waiter;
    const deadline = setTimeout(() => waiter.letGo(), settleWithin);
    waiter.disarm = () => clearTimeout(deadline);
    return waiter;
  }

  private isWriting(): boolean {
    return this.stoppingIds.size > 0 || this.unfinished.size > 0;
  }

  private letGoOfWaitersIfQuiet(): void {
    if (this.isWriting()) return;
    for (const waiter of [...this.waitingForQuiet]) waiter.letGo();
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
    const stopHoldsTheKind = this.freeAfterDeadline(owner);
    const ended = stopping.then(
      () => this.endStopping(owner, stopHoldsTheKind),
      () => this.endStopping(owner, stopHoldsTheKind),
    );
    this.track(owner.id, ended);
  }

  /**
   * A stop that overruns stops holding its own kind off, on the same terms `settled` already sets: the
   * stop is not cancelled, since nothing can cancel work under way, but a reader who turns the kind back
   * on gets it back. Without this a stop that never finishes would lock the kind out for the rest of the
   * session, and turning a kind on and off is the one path with no closing window to bound it.
   */
  private freeAfterDeadline(owner: LifecycleOwner): Hold {
    const { settleWithin } = this.options;
    if (settleWithin === undefined) return { release: () => undefined };
    const deadline = setTimeout(() => this.releaseAndStartAgain(owner), settleWithin);
    return { release: () => clearTimeout(deadline) };
  }

  /**
   * A kind stops being held off in the same step as it may start again, because a kind turned back
   * on between the two would otherwise be held off by a stop that has already finished. A start
   * that throws here is reported and dropped, because this runs inside the promise `settled` waits
   * on and a window waiting to close must not be held by a kind that failed to start again.
   */
  private endStopping(owner: LifecycleOwner, hold: Hold): void {
    hold.release();
    this.releaseAndStartAgain(owner);
  }

  /**
   * Safe to run twice for one stop, because the deadline may have run it already: starting again is
   * itself guarded by what is running.
   */
  private releaseAndStartAgain(owner: LifecycleOwner): void {
    this.stoppingIds.delete(owner.id);
    try {
      this.startAgainIfWanted(owner);
    } catch (error) {
      this.options.onStartFailed?.(owner.id, error);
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
