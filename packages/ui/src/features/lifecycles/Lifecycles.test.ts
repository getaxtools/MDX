import { describe, expect, it } from 'vitest';
import { Lifecycles, type LifecycleOwner } from './Lifecycles';

function recordingOwner(id: string): LifecycleOwner & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    id,
    calls,
    start: () => calls.push('start'),
    stop: () => calls.push('stop'),
  };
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

  it('does not start an owner twice when its start asks to follow again', () => {
    const calls: string[] = [];
    const notes: LifecycleOwner = {
      id: 'notes',
      start: () => {
        calls.push('start');
        lifecycles.follow(() => true);
      },
      stop: () => calls.push('stop'),
    };
    const lifecycles = new Lifecycles([notes]);

    lifecycles.follow(() => true);

    expect(calls).toEqual(['start']);
  });
});
