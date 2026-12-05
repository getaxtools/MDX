const PAGE_INPUT_EVENTS = ['pointerdown', 'keydown', 'wheel'] as const;
const BEFORE_ANY_HANDLER = { capture: true, passive: true };

/** Runs once, at the next pointer, key or wheel input the page receives; gives a way to stop waiting. */
export function onNextPageInput(page: EventTarget, run: () => void): () => void {
  const stopWaiting = () => {
    for (const type of PAGE_INPUT_EVENTS) page.removeEventListener(type, runOnce, BEFORE_ANY_HANDLER);
  };
  const runOnce = () => {
    stopWaiting();
    run();
  };
  for (const type of PAGE_INPUT_EVENTS) page.addEventListener(type, runOnce, BEFORE_ANY_HANDLER);
  return stopWaiting;
}
