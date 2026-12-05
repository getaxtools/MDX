import { isProtectedLocation } from '@mdx/core';
import type { DocumentLocation } from '@mdx/platform';

export interface ShownContent {
  readonly isSectionUnlocked: boolean;
  readonly activeDocument?: DocumentLocation | undefined;
  readonly openLocations: readonly DocumentLocation[];
}

/** True while anything from a protected section can be on screen. */
export function isProtectedContentShown({
  isSectionUnlocked,
  activeDocument,
  openLocations,
}: ShownContent): boolean {
  if (isSectionUnlocked) return true;
  if (activeDocument && isProtectedLocation(activeDocument)) return true;
  return openLocations.some((location) => isProtectedLocation(location));
}
