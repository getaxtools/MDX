import type { ProtectedIdleLockMinutes, ViewSettings } from '@mdx/core';

interface IdleLockTimeState {
  readonly viewSettings: Pick<ViewSettings, 'protectedIdleLockMinutes'>;
}

/** The session of a window, or a fake of one in tests. */
export interface IdleLockTimeSource {
  currentState(): IdleLockTimeState;
  subscribe(listener: (state: IdleLockTimeState) => void): () => void;
}

/** Whole minutes, or `null` when the user chose never to lock on idle. */
export type SendIdleLockTime = (minutes: number | null) => void;

/** Sends the idle time the settings hold now, then again each time the user changes it. */
export function followIdleLockTime(
  source: IdleLockTimeSource,
  sendIdleLockTime: SendIdleLockTime,
): () => void {
  let sentMinutes = source.currentState().viewSettings.protectedIdleLockMinutes;
  sendIdleLockTime(minutesToSend(sentMinutes));
  return source.subscribe(({ viewSettings }) => {
    if (viewSettings.protectedIdleLockMinutes === sentMinutes) return;
    sentMinutes = viewSettings.protectedIdleLockMinutes;
    sendIdleLockTime(minutesToSend(sentMinutes));
  });
}

function minutesToSend(minutes: ProtectedIdleLockMinutes): number | null {
  return minutes === 'never' ? null : minutes;
}
