/** What a workspace kind or a feature runs while it is turned on; nothing of it is built while it is off. */
export interface LifecycleOwner {
  /** The kind or feature it belongs to. */
  readonly id: string;
  start(): void;
  /** Ends every listener, timer and native work it started and drops its state. */
  stop(): void;
}

/** Starts the owner of each kind or feature that is on, and stops the owner of each that is turned off. */
export class Lifecycles {
  private readonly startedIds = new Set<string>();

  constructor(private readonly owners: readonly LifecycleOwner[]) {}

  follow(isTurnedOn: (id: string) => boolean): void {
    for (const owner of this.owners) {
      const isStarted = this.startedIds.has(owner.id);
      if (isTurnedOn(owner.id) === isStarted) continue;
      if (isStarted) this.stopOwner(owner);
      else this.startOwner(owner);
    }
  }

  stopAll(): void {
    for (const owner of this.owners) {
      if (this.startedIds.has(owner.id)) this.stopOwner(owner);
    }
  }

  private startOwner(owner: LifecycleOwner): void {
    this.startedIds.add(owner.id);
    owner.start();
  }

  private stopOwner(owner: LifecycleOwner): void {
    this.startedIds.delete(owner.id);
    owner.stop();
  }
}
