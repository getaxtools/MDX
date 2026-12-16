/**
 * A kind's code loads on turns of its own, because a kind is turned on from a session change that
 * returns nothing, so a test that has just shown such a workspace waits for the started code to
 * publish what it reads before it looks at the snapshot. A load under a loaded machine can take far
 * longer than the turns it takes on its own, so the wait ends on the state and not on a time or turn
 * budget; a state that never arrives ends the test on its own timeout instead.
 */
export async function untilKindCodeIsBuilt(isBuilt: () => boolean): Promise<void> {
  while (!isBuilt()) await new Promise((resolve) => setTimeout(resolve, 0));
}
