import { InMemoryProtectedNotes, type UnlockResult } from '@mdx/platform';

type UnlockListener = () => void;

/** Tells a listener whenever a section was asked to unlock, as the native side does to count it as input. */
export class ProtectedNotesWithUnlockEvents extends InMemoryProtectedNotes {
  private readonly unlockListeners = new Set<UnlockListener>();

  onUnlockAsked(listener: UnlockListener): void {
    this.unlockListeners.add(listener);
  }

  override async setUp(location: string, password: string): Promise<{ readonly recoveryKey: string }> {
    try {
      return await super.setUp(location, password);
    } finally {
      this.announceUnlockAsked();
    }
  }

  override async unlock(location: string, password: string, shouldRemember: boolean): Promise<UnlockResult> {
    try {
      return await super.unlock(location, password, shouldRemember);
    } finally {
      this.announceUnlockAsked();
    }
  }

  override async unlockWithRecoveryKey(
    ...parameters: Parameters<InMemoryProtectedNotes['unlockWithRecoveryKey']>
  ): Promise<UnlockResult> {
    try {
      return await super.unlockWithRecoveryKey(...parameters);
    } finally {
      this.announceUnlockAsked();
    }
  }

  override async unlockOnThisPc(location: string): Promise<UnlockResult> {
    try {
      return await super.unlockOnThisPc(location);
    } finally {
      this.announceUnlockAsked();
    }
  }

  private announceUnlockAsked(): void {
    for (const listener of this.unlockListeners) listener();
  }
}
