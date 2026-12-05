import type { ProtectedIdleLockMinutes, ViewSettings } from '@mdx/core';

interface IdleLockTimeState {
  readonly viewSettings: Pick<ViewSettings, 'protectedIdleLockMinutes'>;
}

/** The session of a window, or a fake of one in tests. */
export interface IdleLockTimeSource {
  currentState(): IdleLockTimeState;
  subscribe(listener: (state: IdleLockTimeState) => void): () => void;
}

/** Whole minutes, or `null` when the user chose never to lock on idle; settles once the app has it. */
export type SendIdleLockTime = (minutes: number | null) => Promise<unknown>;

/**
 * Sends the idle time the settings hold now, then again each time the user changes it. Only one
 * send is on its way at a time, so the app applies the changes in the order the user made them.
 * A send that fails is tried again at the next change of any setting.
 */
export function followIdleLockTime(
  source: IdleLockTimeSource,
  sendIdleLockTime: SendIdleLockTime,
): () => void {
  let wantedMinutes = source.currentState().viewSettings.protectedIdleLockMinutes;
  let sentMinutes: ProtectedIdleLockMinutes | undefined;
  let isSending = false;
  let isStopped = false;

  const sendNewestMinutes = async () => {
    isSending = true;
    while (!isStopped && sentMinutes !== wantedMinutes) {
      const minutes = wantedMinutes;
      const hasArrived = await hasSent(sendIdleLockTime, minutes);
      sentMinutes = hasArrived ? minutes : undefined;
      if (!hasArrived && wantedMinutes === minutes) break;
    }
    isSending = false;
  };

  void sendNewestMinutes();
  const unsubscribe = source.subscribe(({ viewSettings }) => {
    wantedMinutes = viewSettings.protectedIdleLockMinutes;
    if (!isSending) void sendNewestMinutes();
  });
  return () => {
    isStopped = true;
    unsubscribe();
  };
}

async function hasSent(
  sendIdleLockTime: SendIdleLockTime,
  minutes: ProtectedIdleLockMinutes,
): Promise<boolean> {
  try {
    await sendIdleLockTime(minutesToSend(minutes));
    return true;
  } catch {
    return false;
  }
}

function minutesToSend(minutes: ProtectedIdleLockMinutes): number | null {
  return minutes === 'never' ? null : minutes;
}
