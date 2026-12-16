import { afterEach, describe, expect, it, vi } from 'vitest';
import { Lifecycles, type LifecycleOwner } from './Lifecycles';

function recordingOwner(id: string): LifecycleOwner & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    id,
    calls,
    start: () => calls.push('start'),
    stop: () => {
      calls.push('stop');
    },
  };
}

function flushingOwner(id: string): LifecycleOwner & {
  readonly calls: string[];
  finishStop: () => void;
  failStop: (error: Error) => void;
} {
  const calls: string[] = [];
  let finish: () => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  return {
    id,
    calls,
    start: () => calls.push('start'),
    stop: () =>
      new Promise<void>((resolve, reject) => {
        calls.push('stop');
        finish = () => {
          calls.push('flushed');
          resolve();
        };
        fail = reject;
      }),
    finishStop: () => finish(),
    failStop: (error: Error) => fail(error),
  };
}

/**
 * An owner whose stops are each held on their own, so a test can tell one stop's writing from the
 * next one's and finish them one at a time.
 */
function queueingOwner(id: string): LifecycleOwner & {
  readonly calls: string[];
  finishStop: (index: number) => void;
} {
  const calls: string[] = [];
  const finishes: (() => void)[] = [];
  return {
    id,
    calls,
    start: () => calls.push('start'),
    stop: () =>
      new Promise<void>((resolve) => {
        const index = finishes.length;
        calls.push('stop');
        finishes.push(() => {
          calls.push(`flushed ${String(index)}`);
          resolve();
        });
      }),
    finishStop: (index: number) => {
      const finish = finishes[index];
      if (!finish) throw new Error(`no stop ${String(index)} to finish`);
      finish();
    },
  };
}

/**
 * Says whether the waiting is real: waiting for nothing takes a few turns of the microtask queue,
 * while waiting for a stop that is still writing does not end until that stop finishes, so only a
 * `settled` the owner is still holding up reports `pending`.
 */
async function raceSettled(lifecycles: Lifecycles): Promise<'settled' | 'pending'> {
  let turnsLeft = 20;
  const afterAFewTurns = async (): Promise<'pending'> => {
    while (turnsLeft > 0) {
      turnsLeft -= 1;
      await Promise.resolve();
    }
    return 'pending';
  };
  return Promise.race([lifecycles.settled().then<'settled'>(() => 'settled'), afterAFewTurns()]);
}

describe('lifecycles of kinds and features', () => {
  it('a kind that is off is never started', () => {
    const notes = recordingOwner('notes');
    const lifecycles = new Lifecycles([notes]);

    lifecycles.follow(() => false);
    lifecycles.follow(() => false);
    lifecycles.stopAll();

    expect(notes.calls).toEqual([]);
  });

  it('turning a kind off stops its owner', () => {
    const notes = recordingOwner('notes');
    const specViewer = recordingOwner('specViewer');
    const lifecycles = new Lifecycles([notes, specViewer]);
    lifecycles.follow(() => true);

    lifecycles.follow((id) => id !== 'notes');

    expect(notes.calls).toEqual(['start', 'stop']);
    expect(specViewer.calls).toEqual(['start']);
  });

  it('turning a kind on starts its owner once', () => {
    const notes = recordingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => false);

    lifecycles.follow(() => true);
    lifecycles.follow(() => true);

    expect(notes.calls).toEqual(['start']);
  });

  it('starts an owner again after it was turned off and on quickly', () => {
    const notes = recordingOwner('notes');
    const lifecycles = new Lifecycles([notes]);

    lifecycles.follow(() => true);
    lifecycles.follow(() => false);
    lifecycles.follow(() => true);

    expect(notes.calls).toEqual(['start', 'stop', 'start']);
  });

  it('stops every started owner when the window stops', () => {
    const notes = recordingOwner('notes');
    const specViewer = recordingOwner('specViewer');
    const lifecycles = new Lifecycles([notes, specViewer]);
    lifecycles.follow((id) => id === 'specViewer');

    lifecycles.stopAll();

    expect(notes.calls).toEqual([]);
    expect(specViewer.calls).toEqual(['start', 'stop']);
  });

  it('waits for a stop that is still flushing before starting the owner again', async () => {
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);

    lifecycles.follow(() => false);
    lifecycles.follow(() => true);

    expect(notes.calls).toEqual(['start', 'stop']);

    notes.finishStop();
    await lifecycles.settled();

    expect(notes.calls).toEqual(['start', 'stop', 'flushed', 'start']);
  });

  it('settles once every stop that is still flushing has finished', async () => {
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    expect(await raceSettled(lifecycles)).toBe('pending');

    notes.finishStop();
    await lifecycles.settled();

    expect(notes.calls).toEqual(['start', 'stop', 'flushed']);
  });

  it('settles at once when no stop is flushing', async () => {
    const notes = recordingOwner('notes');
    const lifecycles = new Lifecycles([notes]);

    lifecycles.follow(() => true);

    expect(await raceSettled(lifecycles)).toBe('settled');
    expect(notes.calls).toEqual(['start']);
  });

  it('starts the owner again after a stop that failed to flush', async () => {
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    notes.failStop(new Error('the note could not be saved'));
    lifecycles.follow(() => true);
    await lifecycles.settled();

    expect(notes.calls).toEqual(['start', 'stop', 'start']);
  });

  it('stops every started owner when the window stops and waits for their flushes', async () => {
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);

    lifecycles.stopAll();

    expect(await raceSettled(lifecycles)).toBe('pending');

    notes.finishStop();
    await lifecycles.settled();

    expect(notes.calls).toEqual(['start', 'stop', 'flushed']);
  });

  it('does not stop a kind that is waiting on its own stop to start again', async () => {
    const notes = queueingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);
    lifecycles.follow(() => true);

    lifecycles.follow(() => false);

    notes.finishStop(0);
    await lifecycles.settled();

    expect(notes.calls).toEqual(['start', 'stop', 'flushed 0']);
  });

  it('starts a kind once when it is turned off and on twice over while a stop is flushing', async () => {
    const notes = queueingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);
    lifecycles.follow(() => true);

    notes.finishStop(0);
    await lifecycles.settled();

    expect(notes.calls).toEqual(['start', 'stop', 'flushed 0', 'start']);
  });

  it('keeps waiting on the second stop of a kind that was turned off twice over', async () => {
    const notes = queueingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);
    lifecycles.follow(() => true);

    notes.finishStop(0);
    await Promise.resolve();
    lifecycles.follow(() => false);

    expect(notes.calls).toEqual(['start', 'stop', 'flushed 0', 'start', 'stop']);
    expect(await raceSettled(lifecycles)).toBe('pending');

    notes.finishStop(1);
    await lifecycles.settled();

    expect(notes.calls).toEqual(['start', 'stop', 'flushed 0', 'start', 'stop', 'flushed 1']);
  });

  it('starts a kind turned back on just as its stop finishes', async () => {
    const notes = queueingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    notes.finishStop(0);
    await Promise.resolve();
    lifecycles.follow(() => true);
    await lifecycles.settled();

    expect(notes.calls).toEqual(['start', 'stop', 'flushed 0', 'start']);
  });

  it('keeps a caller waiting for a second stop that starts while the first is unfinished', async () => {
    const notes = queueingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);
    lifecycles.follow(() => true);

    let hasSettled = false;
    const waiting = lifecycles.settled().then(() => {
      hasSettled = true;
    });
    notes.finishStop(0);
    await Promise.resolve();
    lifecycles.follow(() => false);
    await raceSettled(lifecycles);

    expect(hasSettled).toBe(false);

    notes.finishStop(1);
    await waiting;

    expect(notes.calls).toEqual(['start', 'stop', 'flushed 0', 'start', 'stop', 'flushed 1']);
  });

  it('reports a start that fails on the way back from a stop and still settles', async () => {
    const calls: string[] = [];
    let finishStop = (): void => {
      throw new Error('stop was never started');
    };
    const notes: LifecycleOwner = {
      id: 'notes',
      start: () => {
        calls.push('start');
        if (calls.length > 1) throw new Error('cannot start again');
      },
      stop: () =>
        new Promise<void>((resolve) => {
          calls.push('stop');
          finishStop = resolve;
        }),
    };
    const failures: string[] = [];
    const lifecycles = new Lifecycles([notes], {
      onStartFailed: (id, error) => {
        failures.push(`${id}: ${String(error)}`);
      },
    });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);
    lifecycles.follow(() => true);

    finishStop();
    await lifecycles.settled();

    expect(calls).toEqual(['start', 'stop', 'start']);
    expect(failures).toEqual(['notes: Error: cannot start again']);
  });

  it('does not start an owner twice when its start asks to follow again', () => {
    const calls: string[] = [];
    const notes: LifecycleOwner = {
      id: 'notes',
      start: () => {
        calls.push('start');
        lifecycles.follow(() => true);
      },
      stop: () => {
        calls.push('stop');
      },
    };
    const lifecycles = new Lifecycles([notes]);

    lifecycles.follow(() => true);

    expect(calls).toEqual(['start']);
  });
});

describe('a stop that overruns the deadline', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('settles once the deadline passes though a stop has not finished', async () => {
    vi.useFakeTimers();
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes], { settleWithin: 2000 });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    let hasSettled = false;
    const settling = lifecycles.settled().then(() => (hasSettled = true));
    await vi.advanceTimersByTimeAsync(1999);
    const hasSettledEarly = hasSettled;
    await vi.advanceTimersByTimeAsync(1);
    await settling;

    expect(hasSettledEarly).toBe(false);
    expect(hasSettled).toBe(true);
    expect(notes.calls).toEqual(['start', 'stop']);
  });

  it('settles at once when nothing is writing, without waiting for the deadline', async () => {
    vi.useFakeTimers();
    const notes = recordingOwner('notes');
    const lifecycles = new Lifecycles([notes], { settleWithin: 2000 });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    await expect(lifecycles.settled()).resolves.toBeUndefined();
  });

  it('settles on the stop finishing rather than waiting out the deadline', async () => {
    vi.useFakeTimers();
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes], { settleWithin: 2000 });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    let hasSettled = false;
    const settling = lifecycles.settled().then(() => (hasSettled = true));
    await vi.advanceTimersByTimeAsync(500);
    notes.finishStop();
    await settling;

    expect(hasSettled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(notes.calls).toEqual(['start', 'stop', 'flushed']);
  });

  it('leaves no timer behind when a caller is let go by the writing going quiet', async () => {
    vi.useFakeTimers();
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes], { settleWithin: 2000 });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    const settling = lifecycles.settled();
    notes.finishStop();
    await settling;

    expect(vi.getTimerCount()).toBe(0);
  });

  it('arms one deadline at a time however often a stop overruns', async () => {
    vi.useFakeTimers();
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes], { settleWithin: 2000 });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    for (let overrun = 0; overrun < 3; overrun += 1) {
      const settling = lifecycles.settled();
      await vi.advanceTimersByTimeAsync(2000);
      await settling;

      expect(vi.getTimerCount()).toBe(0);
    }
    const lastSettling = lifecycles.settled();
    const armedBeforeQuiet = vi.getTimerCount();
    notes.finishStop();
    await lastSettling;

    expect(armedBeforeQuiet).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(notes.calls).toEqual(['start', 'stop', 'flushed']);
  });

  it('starts a kind turned back on after its stop overran the deadline', async () => {
    vi.useFakeTimers();
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes], { settleWithin: 2000 });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    await vi.advanceTimersByTimeAsync(2000);
    lifecycles.follow(() => true);

    expect(notes.calls).toEqual(['start', 'stop', 'start']);
  });

  it('holds a kind off until the deadline passes rather than starting it at once', async () => {
    vi.useFakeTimers();
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes], { settleWithin: 2000 });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    await vi.advanceTimersByTimeAsync(1999);
    lifecycles.follow(() => true);

    expect(notes.calls).toEqual(['start', 'stop']);
  });

  it('starts a kind once when the stop it overran finishes after it has started again', async () => {
    vi.useFakeTimers();
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes], { settleWithin: 2000 });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    await vi.advanceTimersByTimeAsync(2000);
    lifecycles.follow(() => true);
    notes.finishStop();
    await lifecycles.settled();

    expect(notes.calls).toEqual(['start', 'stop', 'start', 'flushed']);
  });

  it('waits for a stop that overran before settling again for a later caller', async () => {
    vi.useFakeTimers();
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes], { settleWithin: 2000 });
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    await vi.advanceTimersByTimeAsync(2000);
    let hasSettled = false;
    const settling = lifecycles.settled().then(() => (hasSettled = true));
    await vi.advanceTimersByTimeAsync(0);
    const hasSettledWhileWriting = hasSettled;
    notes.finishStop();
    await settling;

    expect(hasSettledWhileWriting).toBe(false);
    expect(hasSettled).toBe(true);
  });

  it('waits for the writing with no deadline when none was given', async () => {
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    await expect(raceSettled(lifecycles)).resolves.toBe('pending');
  });

  it('holds a kind off for as long as its stop writes when no deadline was given', () => {
    const notes = flushingOwner('notes');
    const lifecycles = new Lifecycles([notes]);
    lifecycles.follow(() => true);
    lifecycles.follow(() => false);

    lifecycles.follow(() => true);

    expect(notes.calls).toEqual(['start', 'stop']);
  });
});
