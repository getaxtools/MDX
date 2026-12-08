import type { ProtectedIdleLockMinutes, ViewSettings } from '@mdx/core';
import { followViewSetting, type ViewSettingSource } from './followViewSetting';

export type IdleLockTimeSource = ViewSettingSource<Pick<ViewSettings, 'protectedIdleLockMinutes'>>;

/** Whole minutes, or `null` when the user chose never to lock on idle; settles once the app has it. */
export type SendIdleLockTime = (minutes: number | null) => Promise<unknown>;

/** Sends the idle time the settings hold now, then again each time the user changes it. */
export function followIdleLockTime(
  source: IdleLockTimeSource,
  sendIdleLockTime: SendIdleLockTime,
): () => void {
  return followViewSetting(source, {
    read: (settings) => settings.protectedIdleLockMinutes,
    send: (minutes: ProtectedIdleLockMinutes) => sendIdleLockTime(minutes === 'never' ? null : minutes),
  });
}
