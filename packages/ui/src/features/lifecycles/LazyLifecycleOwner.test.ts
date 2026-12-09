import { describe, expect, it } from 'vitest';
import { LazyLifecycleOwner } from './LazyLifecycleOwner';

interface HeldImport {
  readonly finish: () => void;
  readonly fail: () => void;
}

function heldCode() {
  const calls: string[] = [];
  const imports: HeldImport[] = [];
  const failures: unknown[] = [];
  const owner = new LazyLifecycleOwner({
    id: 'specViewer',
    loadCode: () =>
      new Promise<string>((resolve, reject) => {
        imports.push({ finish: () => resolve('code'), fail: () => reject(new Error('offline')) });
      }),
    startWith: (code) => {
      calls.push(`start ${code}`);
      return () => calls.push('stop');
    },
    onLoadFailed: (error) => failures.push(error),
  });
  return { owner, calls, imports, failures };
}

async function settled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('an owner whose code loads on its first start', () => {
  it('starts the loaded code once its import ends', async () => {
    const { owner, calls, imports } = heldCode();

    owner.start();
    imports[0]?.finish();
    await settled();

    expect(calls).toEqual(['start code']);
  });

  it('a stop while the code loads leaves nothing started', async () => {
    const { owner, calls, imports } = heldCode();
    owner.start();

    owner.stop();
    imports[0]?.finish();
    await settled();

    expect(calls).toEqual([]);
  });

  it('a stop and a new start while the code loads start it once', async () => {
    const { owner, calls, imports } = heldCode();
    owner.start();

    owner.stop();
    owner.start();
    imports[0]?.finish();
    await settled();

    expect(imports).toHaveLength(1);
    expect(calls).toEqual(['start code']);
  });

  it('starts at once when the code has loaded before', async () => {
    const { owner, calls, imports } = heldCode();
    owner.start();
    imports[0]?.finish();
    await settled();

    owner.stop();
    owner.start();

    expect(calls).toEqual(['start code', 'stop', 'start code']);
  });

  it('a failed import reports the failure and starts nothing', async () => {
    const { owner, calls, imports, failures } = heldCode();

    owner.start();
    imports[0]?.fail();
    await settled();

    expect(calls).toEqual([]);
    expect(failures).toHaveLength(1);
  });

  it('a failed import is tried again at the next start', async () => {
    const { owner, calls, imports } = heldCode();
    owner.start();
    imports[0]?.fail();
    await settled();

    owner.stop();
    owner.start();
    imports[1]?.finish();
    await settled();

    expect(imports).toHaveLength(2);
    expect(calls).toEqual(['start code']);
  });

  it('a failure after a stop is not reported', async () => {
    const { owner, imports, failures } = heldCode();
    owner.start();

    owner.stop();
    imports[0]?.fail();
    await settled();

    expect(failures).toEqual([]);
  });
});
