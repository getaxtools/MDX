import { describe, expect, it } from 'vitest';

import { WritingInFlight } from './WritingInFlight';

describe('WritingInFlight', () => {
  it('is quiet when nothing has been written', async () => {
    const writing = new WritingInFlight();

    await expect(writing.quiet()).resolves.toBeUndefined();
  });

  it('stays unquiet until a write finishes', async () => {
    const writing = new WritingInFlight();
    let finishWriting: () => void = () => undefined;
    const written = writing.track(new Promise<void>((resolve) => (finishWriting = resolve)));

    let isQuiet = false;
    const waited = writing.quiet().then(() => (isQuiet = true));
    await Promise.resolve();
    const wasQuietWhileWriting = isQuiet;
    finishWriting();
    await written;
    await waited;

    expect(wasQuietWhileWriting).toBe(false);
    expect(isQuiet).toBe(true);
  });

  it('is quiet again after a write that failed', async () => {
    const writing = new WritingInFlight();
    const written = writing.track(Promise.reject(new Error('disk full')));

    await expect(written).rejects.toThrow('disk full');
    await expect(writing.quiet()).resolves.toBeUndefined();
  });

  it('waits for every write, not only the first to finish', async () => {
    const writing = new WritingInFlight();
    const finishers: (() => void)[] = [];
    const hold = () => writing.track(new Promise<void>((resolve) => finishers.push(resolve)));
    const first = hold();
    const second = hold();

    let isQuiet = false;
    const waited = writing.quiet().then(() => (isQuiet = true));
    finishers[0]?.();
    await first;
    await Promise.resolve();
    const wasQuietAfterFirst = isQuiet;
    finishers[1]?.();
    await second;
    await waited;

    expect(wasQuietAfterFirst).toBe(false);
    expect(isQuiet).toBe(true);
  });

  it('gives back what the write resolved with', async () => {
    const writing = new WritingInFlight();

    await expect(writing.track(Promise.resolve('a note'))).resolves.toBe('a note');
  });

  it('waits for a write started while it was already waiting', async () => {
    const writing = new WritingInFlight();
    let finishFirst: () => void = () => undefined;
    const first = writing.track(new Promise<void>((resolve) => (finishFirst = resolve)));

    let isQuiet = false;
    const waited = writing.quiet().then(() => (isQuiet = true));
    // The second write starts after the wait is already under way, so a wait that looked once at
    // what was in flight would let go while this one was still writing.
    await Promise.resolve();
    let finishSecond: () => void = () => undefined;
    const second = writing.track(new Promise<void>((resolve) => (finishSecond = resolve)));
    finishFirst();
    await first;
    // Twice, because the wait goes round its loop and settles a second time before it lets go.
    await Promise.resolve();
    await Promise.resolve();
    const wasQuietBetweenWrites = isQuiet;
    finishSecond();
    await second;
    await waited;

    expect(wasQuietBetweenWrites).toBe(false);
    expect(isQuiet).toBe(true);
  });
});
