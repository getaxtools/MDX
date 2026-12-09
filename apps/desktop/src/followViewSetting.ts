import type { ViewSettings } from '@mdx/core';

interface ViewSettingState<Settings extends Partial<ViewSettings>> {
  readonly viewSettings: Settings;
}

/** The session of a window, or a fake of one in tests. */
export interface ViewSettingSource<Settings extends Partial<ViewSettings>> {
  currentState(): ViewSettingState<Settings>;
  subscribe(listener: (state: ViewSettingState<Settings>) => void): () => void;
}

export interface FollowedViewSetting<Settings extends Partial<ViewSettings>, Value> {
  readonly read: (settings: Settings) => Value;
  /** Settles once the app has the value. */
  readonly send: (value: Value) => Promise<unknown>;
  readonly onSent?: (value: Value) => void;
}

/**
 * Sends the value the settings hold now, then again each time the user changes it. Only one
 * send is on its way at a time, so the app applies the changes in the order the user made them.
 * A send that fails is tried again at the next change of any setting.
 */
export function followViewSetting<Settings extends Partial<ViewSettings>, Value>(
  source: ViewSettingSource<Settings>,
  { read, send, onSent }: FollowedViewSetting<Settings, Value>,
): () => void {
  let wantedValue = read(source.currentState().viewSettings);
  let sentValue: { readonly value: Value } | undefined;
  let isSending = false;
  let isStopped = false;

  const sendNewestValue = async () => {
    isSending = true;
    while (!isStopped && sentValue?.value !== wantedValue) {
      const value = wantedValue;
      const hasArrived = await hasSent(send, value);
      sentValue = hasArrived ? { value } : undefined;
      if (hasArrived) onSent?.(value);
      if (!hasArrived && wantedValue === value) break;
    }
    isSending = false;
  };

  void sendNewestValue();
  const unsubscribe = source.subscribe(({ viewSettings }) => {
    wantedValue = read(viewSettings);
    if (!isSending) void sendNewestValue();
  });
  return () => {
    isStopped = true;
    unsubscribe();
  };
}

async function hasSent<Value>(send: (value: Value) => Promise<unknown>, value: Value): Promise<boolean> {
  try {
    await send(value);
    return true;
  } catch {
    return false;
  }
}
