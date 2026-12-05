import { DEFAULT_VIEW_SETTINGS, type ProtectedIdleLockMinutes } from '@mdx/core';
import { describe, expect, it } from 'vitest';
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

/** Sends stay on their way until the test lets the oldest one arrive, or fail. */
function fakeApp() {
  const sentMinutes: (number | null)[] = [];
  const onTheirWay: { arrive: () => void; fail: () => void }[] = [];
  const send = (minutes: number | null) => {
    sentMinutes.push(minutes);
    return new Promise<void>((resolve, reject) => {
      onTheirWay.push({ arrive: resolve, fail: () => reject(new Error('refused')) });
    });
  };
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  const arrive = async () => {
    onTheirWay.shift()?.arrive();
    await settled();
  };
  const fail = async () => {
    onTheirWay.shift()?.fail();
    await settled();
  };
  return { send, sentMinutes, arrive, fail };
}

describe('followIdleLockTime', () => {
  it('sends the idle time the settings hold at once', () => {
    const { session } = fakeSession(25);
    const app = fakeApp();

    followIdleLockTime(session, app.send);

    expect(app.sentMinutes).toEqual([25]);
  });

  it('sends never as no time', () => {
    const { session } = fakeSession('never');
    const app = fakeApp();

    followIdleLockTime(session, app.send);

    expect(app.sentMinutes).toEqual([null]);
  });

  it('sends the idle time again each time the user changes it', async () => {
    const { session, changeSettings } = fakeSession(10);
    const app = fakeApp();
    followIdleLockTime(session, app.send);

    await app.arrive();
    changeSettings({ protectedIdleLockMinutes: 1 });
    await app.arrive();
    changeSettings({ protectedIdleLockMinutes: 'never' });

    expect(app.sentMinutes).toEqual([10, 1, null]);
  });

  it('sends a change only after the one before it has arrived', async () => {
    const { session, changeSettings } = fakeSession(10);
    const app = fakeApp();
    followIdleLockTime(session, app.send);

    changeSettings({ protectedIdleLockMinutes: 5 });
    const sentBeforeArrival = [...app.sentMinutes];
    await app.arrive();

    expect(sentBeforeArrival).toEqual([10]);
    expect(app.sentMinutes).toEqual([10, 5]);
  });

  it('sends only the newest of several quick changes', async () => {
    const { session, changeSettings } = fakeSession(10);
    const app = fakeApp();
    followIdleLockTime(session, app.send);

    changeSettings({ protectedIdleLockMinutes: 'never' });
    changeSettings({ protectedIdleLockMinutes: 5 });
    await app.arrive();
    await app.arrive();

    expect(app.sentMinutes).toEqual([10, 5]);
  });

  it('sends nothing when quick changes end where the app already is', async () => {
    const { session, changeSettings } = fakeSession(10);
    const app = fakeApp();
    followIdleLockTime(session, app.send);

    changeSettings({ protectedIdleLockMinutes: 5 });
    changeSettings({ protectedIdleLockMinutes: 10 });
    await app.arrive();

    expect(app.sentMinutes).toEqual([10]);
  });

  it('keeps sending changes after a send fails', async () => {
    const { session, changeSettings } = fakeSession(10);
    const app = fakeApp();
    followIdleLockTime(session, app.send);

    changeSettings({ protectedIdleLockMinutes: 5 });
    await app.fail();

    expect(app.sentMinutes).toEqual([10, 5]);
  });

  it('sends the idle time again at the next settings change after a send fails', async () => {
    const { session, changeSettings } = fakeSession(5);
    const app = fakeApp();
    followIdleLockTime(session, app.send);

    await app.fail();
    const sentAfterFailure = [...app.sentMinutes];
    changeSettings({ theme: 'dark' });

    expect(sentAfterFailure).toEqual([5]);
    expect(app.sentMinutes).toEqual([5, 5]);
  });

  it('keeps sending changes after a send throws', async () => {
    const { session, changeSettings } = fakeSession(10);
    const sentMinutes: (number | null)[] = [];
    const send = (minutes: number | null) => {
      sentMinutes.push(minutes);
      if (minutes === 10) throw new Error('refused');
      return Promise.resolve();
    };
    followIdleLockTime(session, send);
    await new Promise((resolve) => setTimeout(resolve, 0));

    changeSettings({ protectedIdleLockMinutes: 5 });

    expect(sentMinutes).toEqual([10, 5]);
  });

  it('sends nothing more when other settings change', async () => {
    const { session, changeSettings } = fakeSession(10);
    const app = fakeApp();
    followIdleLockTime(session, app.send);
    await app.arrive();

    changeSettings({ theme: 'dark' });
    changeSettings({ protectedIdleLockMinutes: 10 });
    await app.arrive();

    expect(app.sentMinutes).toEqual([10]);
  });

  it('sends nothing more once stopped', async () => {
    const { session, changeSettings } = fakeSession(10);
    const app = fakeApp();
    const stop = followIdleLockTime(session, app.send);
    changeSettings({ protectedIdleLockMinutes: 5 });

    stop();
    await app.arrive();
    changeSettings({ protectedIdleLockMinutes: 1 });
    await app.arrive();

    expect(app.sentMinutes).toEqual([10]);
  });
});
