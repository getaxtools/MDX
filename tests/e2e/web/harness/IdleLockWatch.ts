import type { ProtectedNotesWithUnlockEvents } from './ProtectedNotesWithUnlockEvents';

const MINUTE_MS = 60_000;
const DEFAULT_IDLE_LOCK_MS = 10 * MINUTE_MS;
const LONGEST_CHECK_MS = MINUTE_MS;

/**
 * Locks every protected section once the app has had no input for the idle time, as the desktop
 * app's native side does, counting an unlock as input. It counts with the page's own clock and timers, so a test that fakes them
 * decides when the lock falls due.
 */
export class IdleLockWatch {
  private lastInputMs = Date.now();
  private idleLockMs: number | undefined = DEFAULT_IDLE_LOCK_MS;
  private nextCheck: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly protectedNotes: ProtectedNotesWithUnlockEvents) {
    protectedNotes.onUnlockAsked(() => {
      this.noteInput();
    });
    this.scheduleCheck(this.checkAfterMs());
  }

  noteInput(): void {
    this.lastInputMs = Math.max(this.lastInputMs, Date.now());
  }

  /** Whole minutes, or `null` for never; the idle time already spent still counts. */
  useIdleLockMinutes(minutes: number | null): void {
    this.idleLockMs = minutes === null ? undefined : minutes * MINUTE_MS;
    this.scheduleCheck(this.checkAfterMs());
  }

  private checkAfterMs(): number | undefined {
    if (this.idleLockMs === undefined) return undefined;
    const timeLeftMs = this.idleLockMs - (Date.now() - this.lastInputMs);
    return Math.min(Math.max(timeLeftMs, 0), LONGEST_CHECK_MS);
  }

  private scheduleCheck(delayMs: number | undefined): void {
    clearTimeout(this.nextCheck);
    this.nextCheck = delayMs === undefined ? undefined : setTimeout(() => void this.check(), delayMs);
  }

  private async check(): Promise<void> {
    const { idleLockMs } = this;
    if (idleLockMs !== undefined && Date.now() - this.lastInputMs >= idleLockMs) {
      await this.protectedNotes.lockAll();
      this.noteInput();
    }
    this.scheduleCheck(this.checkAfterMs());
  }
}
