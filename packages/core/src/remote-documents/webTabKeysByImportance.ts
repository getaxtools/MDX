import { isRemoteLocation } from '@mdx/platform';
import type { Tab, TabStrip } from '../tabs/TabStrip';

/** The keys of the open web tabs: the active one first, then pinned ones, then the rest in strip order. */
export function webTabKeysByImportance(tabStrip: TabStrip): string[] {
  const activeKey = tabStrip.activeTab()?.location.canonicalKey;
  const rankOf = (tab: Tab) => {
    if (tab.location.canonicalKey === activeKey) return 0;
    return tab.isPinned ? 1 : 2;
  };
  return tabStrip
    .tabs()
    .filter((tab) => isRemoteLocation(tab.location))
    .toSorted((first, second) => rankOf(first) - rankOf(second))
    .map((tab) => tab.location.canonicalKey);
}
