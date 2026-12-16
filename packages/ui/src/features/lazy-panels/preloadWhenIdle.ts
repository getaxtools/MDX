const FIRST_INPUT_EVENTS = ['pointerdown', 'keydown'] as const;
const IDLE_FALLBACK_DELAY_MS = 200;

interface Preloadable {
  load(): Promise<unknown>;
}

/** Runs the callback when the window is idle and returns a function that cancels it. */
function whenIdle(run: () => void): () => void {
  if ('requestIdleCallback' in globalThis) {
    const request = requestIdleCallback(run);
    return () => {
      cancelIdleCallback(request);
    };
  }
  const timer = setTimeout(run, IDLE_FALLBACK_DELAY_MS);
  return () => {
    clearTimeout(timer);
  };
}

/**
 * Loads the modules in idle time, one after another, once the window is first used, so a window
 * left untouched keeps only the code it shows. Returns a function that stops it.
 */
export function preloadWhenIdle(modules: readonly Preloadable[]): () => void {
  let isStopped = false;
  let cancelWait: (() => void) | undefined;

  function preloadFrom(index: number) {
    const module = modules[index];
    if (isStopped || !module) return;
    cancelWait = whenIdle(() => {
      void module
        .load()
        .catch(() => undefined)
        .then(() => {
          preloadFrom(index + 1);
        });
    });
  }

  function stopListening() {
    for (const type of FIRST_INPUT_EVENTS) globalThis.removeEventListener(type, start, true);
  }

  function start() {
    stopListening();
    preloadFrom(0);
  }

  for (const type of FIRST_INPUT_EVENTS) globalThis.addEventListener(type, start, true);
  return () => {
    isStopped = true;
    stopListening();
    cancelWait?.();
  };
}
