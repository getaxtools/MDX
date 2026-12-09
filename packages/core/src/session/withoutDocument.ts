import { clearWordGoal } from '../word-goals/wordGoals';
import type { ViewerState } from './persistedAppState';

/** The state with nothing left that names the document: no tab, closed tab, list entry or setting. */
export function withoutDocument(state: ViewerState, canonicalKey: string): ViewerState {
  const { tabStrip, recentFiles, favourites, wordGoals, injectionIgnoreList } = state;
  const openTabs = tabStrip.isOpen(canonicalKey) ? tabStrip.close(canonicalKey) : tabStrip;
  return {
    ...state,
    tabStrip: openTabs.forgetClosed(canonicalKey),
    recentFiles: recentFiles.remove(canonicalKey),
    favourites: favourites.remove(canonicalKey),
    wordGoals: clearWordGoal(wordGoals, canonicalKey),
    injectionIgnoreList: injectionIgnoreList.withoutDocument(canonicalKey),
  };
}
