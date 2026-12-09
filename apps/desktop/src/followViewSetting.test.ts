import { DEFAULT_VIEW_SETTINGS, type ViewSettings } from '@mdx/core';
import { describe, expect, it } from 'vitest';
import { followViewSetting, type ViewSettingSource } from './followViewSetting';

function fakeSession(webDocumentCacheLimitMegabytes: number) {
  let state = { viewSettings: { ...DEFAULT_VIEW_SETTINGS, webDocumentCacheLimitMegabytes } };
  const listeners = new Set<(shown: typeof state) => void>();
  const session: ViewSettingSource<ViewSettings> = {
    currentState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const changeSettings = (change: Partial<ViewSettings>) => {
    state = { viewSettings: { ...state.viewSettings, ...change } };
    for (const listener of listeners) listener(state);
  };
  return { session, changeSettings };
}

describe('followViewSetting', () => {
  it('sends the cache limit of web documents at once and again each time the user changes it', async () => {
    const { session, changeSettings } = fakeSession(100);
    const sentMegabytes: number[] = [];
    followViewSetting(session, {
      read: (settings) => settings.webDocumentCacheLimitMegabytes,
      send: (megabytes) => Promise.resolve(sentMegabytes.push(megabytes)),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    changeSettings({ theme: 'dark' });
    changeSettings({ webDocumentCacheLimitMegabytes: 0 });

    expect(sentMegabytes).toEqual([100, 0]);
  });

  it('tells once the app has the new value, and not before', async () => {
    const { session, changeSettings } = fakeSession(100);
    let finishSend: () => void = () => undefined;
    const appliedMegabytes: number[] = [];
    followViewSetting(session, {
      read: (settings) => settings.webDocumentCacheLimitMegabytes,
      send: () => new Promise<void>((resolve) => (finishSend = resolve)),
      onSent: (megabytes) => appliedMegabytes.push(megabytes),
    });

    expect(appliedMegabytes).toEqual([]);
    finishSend();
    await new Promise((resolve) => setTimeout(resolve, 0));
    changeSettings({ webDocumentCacheLimitMegabytes: 0 });
    expect(appliedMegabytes).toEqual([100]);
    finishSend();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(appliedMegabytes).toEqual([100, 0]);
  });

  it('does not tell when the app could not take the value', async () => {
    const { session } = fakeSession(100);
    const appliedMegabytes: number[] = [];
    followViewSetting(session, {
      read: (settings) => settings.webDocumentCacheLimitMegabytes,
      send: () => Promise.reject(new Error('offline')),
      onSent: (megabytes) => appliedMegabytes.push(megabytes),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(appliedMegabytes).toEqual([]);
  });
});
