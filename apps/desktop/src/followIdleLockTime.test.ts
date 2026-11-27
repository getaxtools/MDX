import { DEFAULT_VIEW_SETTINGS, type ProtectedIdleLockMinutes } from '@mdx/core';
import { describe, expect, it, vi } from 'vitest';
import { followIdleLockTime, type IdleLockTimeSource } from './followIdleLockTime';

type Settings = typeof DEFAULT_VIEW_SETTINGS;

function fakeSession(protectedIdleLockMinutes: ProtectedIdleLockMinutes) {
  let state = { viewSettings: { ...DEFAULT_VIEW_SETTINGS, protectedIdleLockMinutes } };
  const listeners = new Set<(shown: typeof state) => void>();
  const session: IdleLockTimeSource = {
    currentState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const changeSettings = (change: Partial<Settings>) => {
    state = { viewSettings: { ...state.viewSettings, ...change } };
    for (const listener of listeners) listener(state);
  };
  return { session, changeSettings };
}

describe('followIdleLockTime', () => {
  it('sends the idle time the settings hold at once', () => {
    const { session } = fakeSession(25);
    const sendIdleLockTime = vi.fn();

    followIdleLockTime(session, sendIdleLockTime);

    expect(sendIdleLockTime.mock.calls).toEqual([[25]]);
  });

  it('sends never as no time', () => {
    const { session } = fakeSession('never');
    const sendIdleLockTime = vi.fn();

    followIdleLockTime(session, sendIdleLockTime);

    expect(sendIdleLockTime.mock.calls).toEqual([[null]]);
  });

  it('sends the idle time again each time the user changes it', () => {
    const { session, changeSettings } = fakeSession(10);
    const sendIdleLockTime = vi.fn();
    followIdleLockTime(session, sendIdleLockTime);

    changeSettings({ protectedIdleLockMinutes: 1 });
    changeSettings({ protectedIdleLockMinutes: 'never' });

    expect(sendIdleLockTime.mock.calls).toEqual([[10], [1], [null]]);
  });

  it('sends nothing more when other settings change', () => {
    const { session, changeSettings } = fakeSession(10);
    const sendIdleLockTime = vi.fn();
    followIdleLockTime(session, sendIdleLockTime);

    changeSettings({ theme: 'dark' });
    changeSettings({ protectedIdleLockMinutes: 10 });

    expect(sendIdleLockTime).toHaveBeenCalledTimes(1);
  });

  it('sends nothing more once stopped', () => {
    const { session, changeSettings } = fakeSession(10);
    const sendIdleLockTime = vi.fn();
    const stop = followIdleLockTime(session, sendIdleLockTime);

    stop();
    changeSettings({ protectedIdleLockMinutes: 5 });

    expect(sendIdleLockTime).toHaveBeenCalledTimes(1);
  });
});
