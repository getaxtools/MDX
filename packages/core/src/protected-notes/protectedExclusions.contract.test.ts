import { InMemoryDocumentFiles, protectedNoteLocation, type DocumentLocation } from '@mdx/platform';
import { describe, expect, it } from 'vitest';
import { ExplorerFolders } from '../explorer/ExplorerFolders';
import { FavouritesList } from '../favourites/FavouritesList';
import { fileArcEntries } from '../file-arc/fileArcEntries';
import { parseFavourites } from '../favourites/parseFavourites';
import { RecentFilesList } from '../recent-files/RecentFilesList';
import {
  APP_STATE_SCHEMA_VERSION,
  restoreAppState,
  toPersistedAppState,
  type ViewerState,
} from '../session/persistedAppState';
import { TabStrip } from '../tabs/TabStrip';
import { DEFAULT_VIEW_SETTINGS } from '../view/ViewSettings';
import { WORKSPACE_KINDS } from '../workspace-kinds/workspaceKinds';
import { WorkspaceKindsState } from '../workspace-kinds/WorkspaceKindsState';
import { EMPTY_SNIPPET_LIBRARY } from '../snippets/snippetLibrary';
import { InjectionIgnoreList } from '../prompt-injection/InjectionIgnoreList';

const PLAN = InMemoryDocumentFiles.locationOf(String.raw`E:\Notes\Plan.md`);
const DRAFT = InMemoryDocumentFiles.locationOf(String.raw`E:\Notes\Draft.md`);
const PROTECTED_NOTE = protectedNoteLocation(
  String.raw`e:\notes`,
  '4f1c0a2e9b7d4c3a8e6f5d4c3b2a1f0e',
  'Bank details',
);
const SECTION_FILE = InMemoryDocumentFiles.locationOf(
  String.raw`E:\Notes\.mdx-notes\protected\notes\4f1c0a2e9b7d4c3a8e6f5d4c3b2a1f0e.md`,
);

function stateWith(locations: readonly DocumentLocation[]): ViewerState {
  let tabStrip = TabStrip.empty();
  let recentFiles = RecentFilesList.empty();
  let favourites = FavouritesList.empty();
  for (const location of locations) {
    tabStrip = tabStrip.openOrFocus(location);
    recentFiles = recentFiles.add(location, 1_000);
    favourites = favourites.add(location, 'file');
  }
  return {
    tabStrip,
    recentFiles,
    favourites,
    explorerFolders: ExplorerFolders.empty(),
    viewSettings: DEFAULT_VIEW_SETTINGS,
    workspaceKinds: WorkspaceKindsState.initial(WORKSPACE_KINDS),
    shortcutOverrides: {},
    wordGoals: {},
    snippetLibrary: EMPTY_SNIPPET_LIBRARY,
    injectionIgnoreList: InjectionIgnoreList.empty(),
  };
}

/** Saved state written by hand or by an earlier build, holding the locations as they are. */
function savedStateHolding(locations: readonly DocumentLocation[]): Record<string, unknown> {
  return {
    schemaVersion: APP_STATE_SCHEMA_VERSION,
    tabs: {
      tabs: locations.map((location) => ({ location, isPinned: false, scrollRatio: 0 })),
      activeKey: locations.at(-1)?.canonicalKey,
    },
    recentFiles: locations.map((location) => ({ location, isPinned: false, lastOpenedAtMs: 1_000 })),
    favourites: locations.map((location) => ({ location, kind: 'file' })),
    explorerFolders: locations,
  };
}

/**
 * Every feature of the core that lists, keeps or offers documents, each fed a protected note and a
 * file of a protected section. A feature added here without the rule fails its case.
 */
const FEATURES: Readonly<Record<string, (location: DocumentLocation) => readonly string[]>> = {
  'recent files': (location) =>
    RecentFilesList.empty()
      .add(location, 1_000)
      .entries()
      .map((file) => file.location.canonicalKey),
  favourites: (location) =>
    FavouritesList.empty()
      .add(location, 'file')
      .favourites()
      .map((favourite) => favourite.location.canonicalKey),
  'favourites, after a file moves': (location) =>
    FavouritesList.empty()
      .add(PLAN, 'file')
      .add(DRAFT, 'file')
      .relocate(DRAFT.canonicalKey, location)
      .favourites()
      .map((favourite) => favourite.location.canonicalKey),
  'session restore, tabs': (location) =>
    toPersistedAppState(stateWith([PLAN, location])).tabs.tabs.map((tab) => tab.location.canonicalKey),
  'session restore, recent files and favourites': (location) => {
    const persisted = toPersistedAppState(stateWith([PLAN, location]));
    return [...persisted.recentFiles, ...persisted.favourites].map((entry) => entry.location.canonicalKey);
  },
  'reading saved tabs': (location) =>
    restoreAppState(savedStateHolding([PLAN, location]))
      .tabStrip.tabs()
      .map((tab) => tab.location.canonicalKey),
  'reading saved recent files and favourites': (location) => {
    const restored = restoreAppState(savedStateHolding([PLAN, location]));
    return [...restored.recentFiles.entries(), ...restored.favourites.favourites()].map(
      (entry) => entry.location.canonicalKey,
    );
  },
  'explorer folders': (location) =>
    ExplorerFolders.empty()
      .add(location)
      .folders()
      .map((folder) => folder.canonicalKey),
  'reading saved explorer folders': (location) =>
    restoreAppState(savedStateHolding([PLAN, location]))
      .explorerFolders.folders()
      .map((folder) => folder.canonicalKey),
  'favourites read from a file': (location) =>
    parseFavourites(
      [
        { location: PLAN, kind: 'file' },
        { location, kind: 'file' },
      ],
      [],
    )
      .favourites()
      .map((favourite) => favourite.location.canonicalKey),
  'file arc, from the tree': (location) =>
    fileArcEntries({
      roots: [{ label: 'Notes', children: [{ label: 'Secret', file: location }] }],
      recentFiles: [],
      openTabKeys: new Set(),
    }).map((entry) => entry.location.canonicalKey),
  'file arc, from recent files': (location) =>
    fileArcEntries({ roots: [], recentFiles: [location], openTabKeys: new Set() }).map(
      (entry) => entry.location.canonicalKey,
    ),
};

describe('protected notes are left out by every feature', () => {
  for (const [feature, keysAfterAdding] of Object.entries(FEATURES)) {
    it(`${feature} never holds a protected note or a file of a protected section`, () => {
      expect(keysAfterAdding(PROTECTED_NOTE)).not.toContain(PROTECTED_NOTE.canonicalKey);
      expect(keysAfterAdding(SECTION_FILE)).not.toContain(SECTION_FILE.canonicalKey);
      expect(keysAfterAdding(PLAN)).toContain(PLAN.canonicalKey);
    });
  }
});
